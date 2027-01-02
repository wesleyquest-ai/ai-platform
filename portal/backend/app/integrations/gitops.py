"""Project-only changes on main. No shell, checkout or execution of repository code."""

import asyncio
import base64
import json
import logging
import re
import ssl
import tempfile
from contextlib import asynccontextmanager

import certifi
import httpx
import yaml
from fastapi import HTTPException
from pydantic import SecretStr

from ..catalog import Change, Definition, adapter
from ..quota import check_minimum, container_defaults
from ..rendering import project_renderer as renderer
from ..rendering import storage_config
from ..services.resource_pool import Reserve, ReserveChange
from . import git_confirmation
from .gitlab import GitLab
from .trace import request

PIPELINE_ACCESS = "platform/dataops/airflow/access/dev.json"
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


def hard_limits(project: Definition) -> dict[str, str]:
    return renderer.hard_limits(project.model_dump())


def render(
    change: Change,
    projects: dict[str, Definition],
    files: dict[str, str | None],
    repository: str,
    step=None,
    web_url=None,
):
    key = change.id
    active = f"projects/definitions/{key}.yaml"
    paths = renderer.paths(key)
    current = adapter.validate_json(files[CATALOG])
    deleting = change.action == "purge"
    deleted = json.loads(files[renderer.DELETED])
    marker = renderer.marker(key)
    phase = json.loads(files[marker]) if files[marker] else None
    if current != projects or key in deleted or (phase and not deleting):
        raise conflict()
    if deleting:
        transitions = {"freeze": None, "release": "freeze", "purge": "release"}
        if step not in transitions or phase not in (transitions[step], step):
            raise conflict()
    change.validate_against(current)
    templates = {name: files[f"projects/templates/{name}.yaml"] for name in TEMPLATES}
    try:
        profile = storage_config.project_profile(
            files.get(storage_config.STORAGE), files.get(storage_config.NFS), set(current) | {key}
        )
        if profile:
            templates["workspace"] = renderer.workspace_bases(
                files.get(renderer.PORTAL_CONFIG), files.get(renderer.WORKSPACE_CONFIG)
            )
    except (ValueError, TypeError, KeyError, yaml.YAMLError) as exc:
        raise HTTPException(409, "Check storage and Workspace configuration in GitOps.") from exc
    if profile:
        templates["storage"] = profile
        if deleting and profile["cleanup"] != "managed":
            raise HTTPException(409, "NAS storage requires manual review.")
    elif any(files.get(path) is not None for path in renderer.storage_paths(key).values()):
        raise conflict()
    project = current[key] if deleting else change.project
    if project.id != key:
        raise conflict()
    try:
        generated = renderer.manifests(project.model_dump(), templates, phase)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    ns = yaml.safe_load(generated[paths["namespace"]])
    policy = yaml.safe_load(generated[paths["policies"]])
    scope, app = yaml.safe_load_all(generated[paths["application"]])
    repo_url = (web_url or f"https://github.com/{repository}") + ".git"
    namespace = renderer.development_namespace(key)
    destination = {"server": "https://kubernetes.default.svc", "namespace": namespace}
    if (
        ns["resources"] != ["../../base/namespace"] + (["volumes.yaml"] if profile else [])
        or yaml.safe_load(ns["patches"][0]["patch"])[0]["value"] != namespace
        or policy["namespace"] != namespace
        or policy["resources"]
        != ["../../base/policies", "../../base/portal-reader"]
        + (["../../base/drain"] if phase else [])
        + (["claims.yaml"] if profile else [])
        + templates.get("workspace", [])
        or scope["spec"]["sourceRepos"] != [repo_url]
        or scope["spec"]["destinations"] != [destination]
        or app["spec"]["destination"] != destination
        or app["spec"]["source"]
        != {
            "repoURL": repo_url,
            "targetRevision": "main",
            "path": f"projects/{key}/policies",
        }
        or app["spec"]["project"] != namespace + "-policies"
        or any(doc["metadata"]["name"] != namespace + "-policies" for doc in (app, scope))
    ):
        raise conflict()
    index = yaml.safe_load(files[INDEX])
    entries = index["resources"]
    expected = renderer.namespace_entries(adapter.dump_python(current))
    prod_paths = renderer.production_paths(key)
    if not (change.previous and change.previous.production) and any(
        files.get(path) is not None for path in prod_paths.values()
    ):
        raise conflict()
    if project.production:
        scope_prod, app_prod, services = yaml.safe_load_all(generated[prod_paths["application"]])
        dest = {**destination, "namespace": key + "-prod"}
        if (
            any(
                p["spec"]["sourceRepos"] != [repo_url] or p["spec"]["destinations"] != [dest]
                for p in (scope_prod, services)
            )
            or app_prod["spec"]["source"]
            != {"repoURL": repo_url, "targetRevision": "main", "path": f"projects/{key}/production"}
            or app_prod["spec"]["destination"] != dest
            or app_prod["spec"]["project"] != key + "-prod-policies"
        ):
            raise conflict()
    if files[INDEX] != renderer.index(expected):
        raise conflict()
    updates = generated
    if change.action == "create":
        if any(files[p] is not None for p in (*generated, active)):
            raise conflict()
    else:
        previous = generated if deleting else renderer.manifests(current[key].model_dump(), templates)
        if Definition.model_validate(yaml.safe_load(files[active])) != current[key]:
            raise conflict()
        if any(files[path] != content for path, content in previous.items()):
            raise conflict()
    if deleting:
        if step in renderer.PHASES:
            if phase == step:
                return {}
            changed = renderer.manifests(project.model_dump(), templates, step)
            changed[marker] = json.dumps(step) + "\n"
            # Remove the managed scheduler grant before draining the namespace.
            if step == "freeze" and files.get(PIPELINE_ACCESS):
                enabled = json.loads(files[PIPELINE_ACCESS])
                if enabled.pop(key, None) is not None:
                    changed[PIPELINE_ACCESS] = json.dumps(enabled, indent=2, sort_keys=True) + "\n"
            return {p: v for p, v in changed.items() if files[p] != v}
        current.pop(key)
        updates = {path: None for path in generated}
        updates[active] = None
        updates[marker] = None
        updates[INDEX] = renderer.index(entry for entry in entries if entry != f"{key}/namespace")
        updates[renderer.DELETED] = renderer.catalog(sorted([*deleted, key]))
    else:
        current[key] = project
        updates[INDEX] = renderer.index(renderer.namespace_entries(adapter.dump_python(current)))
        updates[active] = yaml.safe_dump(project.model_dump(), sort_keys=False, allow_unicode=True)
    try:
        updates[CATALOG] = renderer.catalog(adapter.dump_python(current))
        indexes = (CATALOG, renderer.DELETED)
        if sum(len(updates.get(path, files[path]).encode()) for path in indexes) > 950_000:
            raise ValueError("Catalog too large")
    except ValueError as exc:
        raise HTTPException(422, "Project catalog is too large.") from exc
    return {path: value for path, value in updates.items() if files.get(path) != value}


def github_tls() -> ssl.SSLContext:
    # SSL_CERT_FILE supplies the platform CA for OIDC. GitHub also needs public roots.
    context = ssl.create_default_context()
    context.load_verify_locations(cafile=certifi.where())
    return context


class GitHub:
    def __init__(self, client, repository):
        self.client = client
        self.repository = repository
        self.commit_url = f"https://github.com/{repository}/commit/"
        self.retried = False

    async def get(self, path, **kwargs):
        # One transient read retry shared by all files and tree comparisons.
        try:
            response = (await self.client.get(path, **kwargs)).raise_for_status()
        except (httpx.TransportError, httpx.HTTPStatusError) as exc:
            if self.retried or (
                isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code not in (502, 503, 504)
            ):
                raise
            self.retried = True
            await asyncio.sleep(0.5)
            response = (await self.client.get(path, **kwargs)).raise_for_status()
        return response.json()

    async def confirm(self, marker, parent=None):
        tip = await self.get("commits/main", params={"per_page": 1})
        if parent and [p["sha"] for p in tip["parents"]] != [parent]:
            return None
        if tip["commit"]["message"].rstrip().endswith("\n\n" + marker):
            return tip["sha"]

    async def contains(self, base, revision):
        result = await self.get(f"compare/{base}...{revision}", params={"per_page": 1})
        return result.get("status") in ("ahead", "identical") and result["merge_base_commit"]["sha"] == base

    async def _tree(self, revision):
        root = (await self.get(f"git/commits/{revision}"))["tree"]["sha"]
        tree = await self.get(f"git/trees/{root}", params={"recursive": "1"})
        if tree["truncated"]:
            raise conflict()
        return {item["path"]: item for item in tree["tree"]}

    async def tree_files(self, revision):
        entries = self.entries if revision == self.head else await self._tree(revision)
        return {
            path: (item["mode"], item["sha"]) for path, item in entries.items() if item["type"] != "tree"
        }

    async def read(self, paths):
        head = (await self.get("git/ref/heads/main"))["object"]["sha"]
        self.head = head
        self.entries = entries = await self._tree(head)

        async def read(path):
            item = entries.get(path)
            if not item:
                return None
            if item["mode"] != "100644" or item["size"] > 1_000_000:
                raise conflict()
            result = await self.get("git/blobs/" + item["sha"])
            return base64.b64decode(result["content"]).decode()

        files = {path: await read(path) for path in paths}
        return head, files

    write = git_confirmation.submit

    async def send(self, head, updates, headline, body):
        changes = {
            "additions": [
                {"path": p, "contents": base64.b64encode(v.encode()).decode()}
                for p, v in updates.items()
                if v is not None
            ],
            "deletions": [{"path": p} for p, v in updates.items() if v is None],
        }
        payload = {
            "branch": {"repositoryNameWithOwner": self.repository, "branchName": "main"},
            "expectedHeadOid": head,
            "message": {
                "headline": headline,
                "body": body,
            },
            "fileChanges": changes,
        }
        try:
            with request("POST", "/graphql") as call:
                response = await self.client.post(
                    "https://api.github.com/graphql",
                    json={"query": COMMIT, "variables": {"input": payload}},
                )
                call["status"] = response.status_code
            result = response.raise_for_status().json()
            if result.get("errors"):
                raise HTTPException(
                    409, "Commit rejected. Check main, branch rules and writer permissions."
                )
            committed = result["data"]["createCommitOnBranch"]["commit"]
            return {"commit": committed["oid"], "url": committed["url"]}
        except (httpx.ConnectTimeout, httpx.ConnectError, httpx.PoolTimeout):
            raise
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code < 500:
                raise
            raise git_confirmation.Unconfirmed() from exc
        except (httpx.TransportError, ValueError, KeyError, TypeError, AttributeError) as exc:
            raise git_confirmation.Unconfirmed() from exc


async def includes_revision(settings, base, revision):
    if not all(re.fullmatch("[0-9a-f]{40}", sha or "") for sha in (base, revision)):
        return False
    if base == revision:
        return True
    async with writer(
        settings.gitops_repository,
        settings.gitops_write_token,
        settings.gitops_web_url if settings.gitops_provider == "gitlab" else None,
    ) as remote:
        return await remote.contains(base, revision)


async def confirmed_revision(settings, oid):
    async with writer(
        settings.gitops_repository,
        settings.gitops_write_token,
        settings.gitops_web_url if settings.gitops_provider == "gitlab" else None,
    ) as remote:
        return await remote.confirm(git_confirmation.trailer(oid))


@asynccontextmanager
async def writer(repository, token, gitlab_url):
    if gitlab_url:
        with tempfile.TemporaryDirectory() as directory:
            yield GitLab(gitlab_url, token, directory)
        return
    headers = {"Authorization": f"Bearer {token.get_secret_value()}"}
    async with httpx.AsyncClient(
        base_url=f"https://api.github.com/repos/{repository}/",
        headers=headers,
        timeout=10,
        verify=github_tls(),
    ) as client:
        yield GitHub(client, repository)


async def commit(
    change: Change | ReserveChange,
    projects: dict[str, Definition],
    repository: str,
    token: SecretStr,
    subject: str,
    *,
    expected_reserve: Reserve | None,
    step: str | None = None,
    gitlab_url: str | None = None,
) -> dict:
    paths = [CATALOG]
    if isinstance(change, ReserveChange):
        headline = "chore(projects): update platform reserve"
        changing_quota = True
    else:
        key = change.id
        headline = f"chore(projects): {step or change.action} {key}"
        paths.extend(
            [
                INDEX,
                renderer.marker(key),
                renderer.DELETED,
                f"projects/definitions/{key}.yaml",
                RENDERER,
                storage_config.STORAGE,
                storage_config.NFS,
                renderer.PORTAL_CONFIG,
                renderer.WORKSPACE_CONFIG,
                *renderer.paths(key).values(),
                *renderer.storage_paths(key).values(),
                *renderer.production_paths(key).values(),
                *(f"projects/templates/{name}.yaml" for name in TEMPLATES),
            ]
        )
        if step == "freeze":
            paths.append(PIPELINE_ACCESS)
        changing_quota = change.changes_capacity
        if changing_quota:
            paths.append(LIMIT_RANGE)
    if changing_quota:
        paths.append(POOL)
    async with writer(repository, token, gitlab_url) as remote:
        stage = "read"
        try:
            head, files = await remote.read(paths)
            stage = "render"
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
                    if change.project.production:
                        check_minimum(
                            change.project.production,
                            container_defaults(files[LIMIT_RANGE]),
                            "Production LimitRange defaults",
                        )
                if (
                    step == "purge"
                    and change.action == "purge"
                    and key in json.loads(files[renderer.DELETED])
                    and key not in adapter.validate_json(files[CATALOG])
                    and all(
                        files[p] is None
                        for p in [
                            renderer.marker(key),
                            f"projects/definitions/{key}.yaml",
                            *renderer.paths(key).values(),
                            *renderer.storage_paths(key).values(),
                            *renderer.production_paths(key).values(),
                        ]
                    )
                ):
                    return {"commit": head}
                updates = render(change, projects, files, repository, step, gitlab_url)
                if not updates:
                    return {"commit": head}
            stage = "write"
            return await remote.write(
                head, updates, headline, "Portal administrator (OIDC sub): " + json.dumps(subject)
            )
        except (
            httpx.HTTPError,
            ValueError,
            TypeError,
            AttributeError,
            KeyError,
            IndexError,
            yaml.YAMLError,
        ) as exc:
            provider = "GitLab" if gitlab_url else "GitHub"
            reason = type(exc).__name__
            if isinstance(exc, httpx.HTTPStatusError):
                reason = f"HTTP {exc.response.status_code}"
            # Never expose provider response bodies, headers or credentials.
            detail = f"{provider} {stage} failed ({reason})."
            logging.getLogger(__name__).warning("GitOps change failed: %s", detail)
            if stage == "write":
                detail += " Check GitOps main before retrying."
            else:
                detail += " No commit submitted."
            raise HTTPException(502, detail) from exc
