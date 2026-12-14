"""Project-only changes on main. No shell, checkout or execution of repository code."""

import asyncio
import base64
import json
import logging
import ssl

import certifi
import httpx
import yaml
from fastapi import HTTPException
from pydantic import SecretStr

from .. import project_renderer as renderer
from ..catalog import Change, Definition, adapter
from ..pool import Reserve, ReserveChange
from ..quota import check_minimum, container_defaults

LIMIT_RANGE = "projects/base/policies/limit-range.yaml"
CATALOG = renderer.CATALOG
POOL = renderer.POOL
INDEX = renderer.INDEX
TEMPLATES = renderer.TEMPLATES
RENDERER = renderer.FORMAT_PATH
COMMIT = """
mutation Commit($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid url } }
}
"""


def conflict():
    return HTTPException(409, "GitOps changed or generated files differ. Refresh and check main.")


def hard_limits(project: Definition, retired: bool = False) -> dict[str, str]:
    return renderer.hard_limits(project.development.model_dump(), retired)


def render(change: Change, projects: dict[str, Definition], files: dict[str, str | None], repository: str):
    key = change.id
    active = f"projects/definitions/{key}.yaml"
    archived = f"projects/retired/{key}.yaml"
    paths = renderer.paths(key)
    current = adapter.validate_json(files[CATALOG])
    if current != projects or files[archived] is not None:
        raise conflict()
    change.validate_against(current)
    templates = {name: files[f"projects/templates/{name}.yaml"] for name in TEMPLATES}
    deleting = change.action == "delete"
    project = current[key] if deleting else change.project
    generated = renderer.manifests(project.model_dump(), templates, deleting)
    ns = yaml.safe_load(generated[paths["namespace"]])
    policy = yaml.safe_load(generated[paths["policies"]])
    scope, app = yaml.safe_load_all(generated[paths["application"]])
    destination = {"server": "https://kubernetes.default.svc", "namespace": key}
    if (
        ns["resources"] != ["../../base/namespace"]
        or yaml.safe_load(ns["patches"][0]["patch"])[0]["value"] != key
        or policy["namespace"] != key
        or policy["resources"] != ["../../base/policies", "../../base/portal-reader"]
        or scope["spec"]["destinations"] != [destination]
        or app["spec"]["destination"] != destination
        or app["spec"]["source"]
        != {
            "repoURL": f"https://github.com/{repository}.git",
            "targetRevision": "main",
            "path": f"projects/{key}/policies",
        }
        or app["spec"]["project"] != key + "-policies"
        or any(doc["metadata"]["name"] != key + "-policies" for doc in (app, scope))
    ):
        raise conflict()
    index = yaml.safe_load(files[INDEX])
    entries = index["resources"]
    if not isinstance(entries, list) or not all(f"{name}/namespace" in entries for name in current):
        raise conflict()
    updates = generated
    if change.action == "create":
        if f"{key}/namespace" in entries or any(files[p] is not None for p in (*generated, active)):
            raise conflict()
        if files[INDEX] != renderer.index(entries):
            raise conflict()
        updates[INDEX] = renderer.index([*entries, f"{key}/namespace"])
    else:
        previous = renderer.manifests(current[key].model_dump(), templates)
        if Definition.model_validate(yaml.safe_load(files[active])) != current[key] or any(
            files[path] != content for path, content in previous.items()
        ):
            raise conflict()
    if deleting:
        current.pop(key)
        updates[archived] = files[active]
        updates[active] = None
    else:
        current[key] = project
        updates[active] = yaml.safe_dump(project.model_dump(), sort_keys=False, allow_unicode=True)
    try:
        updates[CATALOG] = renderer.catalog(adapter.dump_python(current))
    except ValueError as exc:
        raise HTTPException(422, "Project catalog is too large.") from exc
    return {path: value for path, value in updates.items() if files[path] != value}


def github_tls() -> ssl.SSLContext:
    # SSL_CERT_FILE supplies the platform CA for OIDC. GitHub also needs public roots.
    context = ssl.create_default_context()
    context.load_verify_locations(cafile=certifi.where())
    return context


def defaults_error(exc: httpx.HTTPError) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        status = exc.response.status_code
        if status == 401:
            return "GitHub rejected the GitOps token (401). Check its expiration and validity."
        if status == 429 or (status == 403 and exc.response.headers.get("x-ratelimit-remaining") == "0"):
            return "GitHub API rate limit reached. Try again later."
        if status == 403:
            return "GitHub denied access (403). Check repository permissions and organization approval."
        if status == 404:
            return f"GitHub could not find or access {LIMIT_RANGE} on main (404)."
        return f"GitHub returned HTTP {status} while reading container defaults."
    if isinstance(exc, httpx.TimeoutException):
        return "GitHub timed out while reading container defaults. Retry or check network access."
    if isinstance(exc, httpx.ConnectError):
        if isinstance(exc.__cause__, ssl.SSLCertVerificationError) or "CERTIFICATE_VERIFY_FAILED" in str(
            exc
        ):
            return "GitHub TLS certificate verification failed. Check the backend CA configuration."
        return "Cannot connect to api.github.com. Check backend DNS and HTTPS access."
    return "Could not read GitOps container defaults."


async def read_defaults(repository: str, token: SecretStr) -> dict[str, int]:
    headers = {
        "Authorization": f"Bearer {token.get_secret_value()}",
        "Accept": "application/vnd.github.raw+json",
    }
    try:
        async with httpx.AsyncClient(timeout=10, verify=github_tls()) as client:
            response = await client.get(
                f"https://api.github.com/repos/{repository}/contents/{LIMIT_RANGE}",
                params={"ref": "main"},
                headers=headers,
            )
            return container_defaults(response.raise_for_status().text)
    except httpx.HTTPError as exc:
        detail = defaults_error(exc)
        logging.getLogger(__name__).warning("GitOps defaults failed (%s): %s", type(exc).__name__, detail)
        raise HTTPException(503, detail) from exc


async def commit(
    change: Change | ReserveChange,
    projects: dict[str, Definition],
    repository: str,
    token: SecretStr,
    subject: str,
    *,
    expected_reserve: Reserve | None,
) -> dict:
    paths = [CATALOG]
    if isinstance(change, ReserveChange):
        headline = "chore(projects): update platform reserve"
        changing_quota = True
    else:
        key = change.id
        headline = f"chore(projects): {change.action} {key}"
        paths.extend(
            [
                INDEX,
                f"projects/definitions/{key}.yaml",
                f"projects/retired/{key}.yaml",
                RENDERER,
                *renderer.paths(key).values(),
                *(f"projects/templates/{name}.yaml" for name in TEMPLATES),
            ]
        )
        changing_quota = change.project and (
            not change.previous or change.previous.development != change.project.development
        )
        if changing_quota:
            paths.append(LIMIT_RANGE)
    if changing_quota:
        paths.append(POOL)
    headers = {"Authorization": f"Bearer {token.get_secret_value()}"}
    async with httpx.AsyncClient(
        base_url=f"https://api.github.com/repos/{repository}/",
        headers=headers,
        timeout=10,
        verify=github_tls(),
    ) as client:
        try:
            head = (await client.get("git/ref/heads/main")).raise_for_status().json()["object"]["sha"]
            root = (await client.get(f"git/commits/{head}")).raise_for_status().json()["tree"]["sha"]
            tree = (
                (await client.get(f"git/trees/{root}", params={"recursive": "1"})).raise_for_status().json()
            )
            if tree["truncated"]:
                raise conflict()
            entries = {item["path"]: item for item in tree["tree"]}

            async def read(path):
                item = entries.get(path)
                if not item:
                    return None
                if item["mode"] != "100644" or item["size"] > 1_000_000:
                    raise conflict()
                result = (await client.get("git/blobs/" + item["sha"])).raise_for_status().json()
                return base64.b64decode(result["content"]).decode()

            files = dict(zip(paths, await asyncio.gather(*(read(p) for p in paths)), strict=True))
            if RENDERER in files and (files[RENDERER] or "").strip() != renderer.FORMAT_VERSION:
                raise HTTPException(
                    409, "Incompatible project manifest format. Align GitOps and portal versions."
                )
            # Both inputs used for admission must match the same immutable Git revision.
            if changing_quota and (
                not files[POOL] or Reserve.model_validate_json(files[POOL]) != expected_reserve
            ):
                raise conflict()
            if isinstance(change, ReserveChange):
                if adapter.validate_json(files[CATALOG]) != projects or change.previous != expected_reserve:
                    raise conflict()
                updates = {POOL: change.reserved.model_dump_json(indent=2) + "\n"}
            else:
                if changing_quota:
                    check_minimum(
                        change.project.development,
                        container_defaults(files[LIMIT_RANGE]),
                        "LimitRange defaults",
                    )
                updates = render(change, projects, files, repository)
            changes = {
                "additions": [
                    {"path": p, "contents": base64.b64encode(v.encode()).decode()}
                    for p, v in updates.items()
                    if v is not None
                ],
                "deletions": [{"path": p} for p, v in updates.items() if v is None],
            }
            payload = {
                "branch": {"repositoryNameWithOwner": repository, "branchName": "main"},
                "expectedHeadOid": head,
                "message": {
                    "headline": headline,
                    "body": "Portal administrator (OIDC sub): " + json.dumps(subject),
                },
                "fileChanges": changes,
            }
            result = (
                (
                    await client.post(
                        "https://api.github.com/graphql",
                        json={"query": COMMIT, "variables": {"input": payload}},
                    )
                )
                .raise_for_status()
                .json()
            )
            if result.get("errors"):
                raise HTTPException(
                    409, "Commit rejected. Check main, branch rules and writer permissions."
                )
            committed = result["data"]["createCommitOnBranch"]["commit"]
            return {"commit": committed["oid"], "url": committed["url"]}
        except (
            httpx.HTTPError,
            ValueError,
            TypeError,
            AttributeError,
            KeyError,
            IndexError,
            yaml.YAMLError,
        ) as exc:
            logging.getLogger(__name__).warning("GitOps change failed (%s)", type(exc).__name__)
            raise HTTPException(
                502, "Could not confirm the commit. Check GitOps main before retrying."
            ) from exc
