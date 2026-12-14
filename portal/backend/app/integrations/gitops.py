"""Project-only changes on main. No shell, checkout or execution of repository code."""

import asyncio
import base64
import json
import logging

import httpx
import yaml
from fastapi import HTTPException
from pydantic import SecretStr

from ..catalog import Change, Definition, adapter
from ..quota import check_minimum, container_defaults

LIMIT_RANGE = "projects/base/policies/limit-range.yaml"
CATALOG = "apps/portal-live/projects.json"
INDEX = "projects/kustomization.yaml"
TEMPLATES = ("application", "namespace", "policies")
COMMIT = """
mutation Commit($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid url } }
}
"""


def conflict():
    return HTTPException(409, "GitOps changed or generated files differ. Refresh and check main.")


def hard_limits(project: Definition, retired: bool = False) -> dict[str, str]:
    config = project.development

    def cpu(n):
        return str(n // 1000) if n % 1000 == 0 else f"{n}m"

    def memory(n):
        return f"{n // 1024}Gi" if n % 1024 == 0 else f"{n}Mi"

    return {
        "requests.cpu": cpu(config.cpuRequestMillis),
        "requests.memory": memory(config.memoryRequestMiB),
        "limits.cpu": cpu(config.cpuLimitMillis),
        "limits.memory": memory(config.memoryLimitMiB),
        "pods": "0" if retired else str(config.pods),
    }


def quota(project: Definition, retired: bool) -> str:
    hard = hard_limits(project, retired)
    patch = {
        "apiVersion": "v1",
        "kind": "ResourceQuota",
        "metadata": {"name": "project-capacity"},
        "spec": {"hard": hard},
    }
    return "  - patch: |-\n" + "".join(
        "      " + line + "\n" for line in yaml.safe_dump(patch).splitlines()
    )


def render(change: Change, projects: dict[str, Definition], files: dict[str, str | None], repository: str):
    key = change.id
    active = f"projects/definitions/{key}.yaml"
    archived = f"projects/retired/{key}.yaml"
    namespace = f"projects/{key}/namespace/kustomization.yaml"
    policies = f"projects/{key}/policies/kustomization.yaml"
    application = f"clusters/onprem/project-policies/{key}-policies.yaml"
    current = adapter.validate_json(files[CATALOG])
    if current != projects or files[archived] is not None:
        raise conflict()
    change.validate_against(current)
    templates = {
        name: files[f"projects/templates/{name}.yaml"].replace("__ID__", key) for name in TEMPLATES
    }
    ns = yaml.safe_load(templates["namespace"])
    policy = yaml.safe_load(templates["policies"])
    scope, app = yaml.safe_load_all(templates["application"])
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
    updates = {}
    deleting = change.action == "delete"
    if change.action == "create":
        if f"{key}/namespace" in entries or any(
            files[p] is not None for p in (namespace, policies, application, active)
        ):
            raise conflict()
        index["resources"] = sorted([*entries, f"{key}/namespace"])
        updates[INDEX] = yaml.safe_dump(index, sort_keys=False).replace("\n- ", "\n  - ")
        updates[namespace] = templates["namespace"]
        updates[application] = templates["application"]
    else:
        if (
            Definition.model_validate(yaml.safe_load(files[active])) != current[key]
            or files[namespace] != templates["namespace"]
            or files[application] != templates["application"]
            or files[policies] != templates["policies"] + quota(current[key], False)
        ):
            raise conflict()
    if deleting:
        project = current.pop(key)
        updates[archived] = files[active]
        updates[active] = None
    else:
        project = change.project
        current[key] = project
        updates[active] = yaml.safe_dump(project.model_dump(), sort_keys=False, allow_unicode=True)
    updates[policies] = templates["policies"] + quota(project, deleting)
    yaml.safe_load(updates[policies])
    updates[CATALOG] = (
        json.dumps(adapter.dump_python(current), ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    )
    if len(updates[CATALOG].encode()) > 950_000:
        raise HTTPException(422, "Project catalog is too large.")
    return {path: value for path, value in updates.items() if files[path] != value}


async def read_defaults(repository: str, token: SecretStr) -> dict[str, int]:
    headers = {
        "Authorization": f"Bearer {token.get_secret_value()}",
        "Accept": "application/vnd.github.raw+json",
    }
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(
                f"https://api.github.com/repos/{repository}/contents/{LIMIT_RANGE}",
                params={"ref": "main"},
                headers=headers,
            )
            return container_defaults(response.raise_for_status().text)
    except httpx.HTTPError as exc:
        raise HTTPException(503, "Could not read GitOps container defaults.") from exc


async def commit(
    change: Change, projects: dict[str, Definition], repository: str, token: SecretStr, subject: str
) -> dict:
    key = change.id
    paths = [
        CATALOG,
        INDEX,
        f"projects/definitions/{key}.yaml",
        f"projects/retired/{key}.yaml",
        f"projects/{key}/namespace/kustomization.yaml",
        f"projects/{key}/policies/kustomization.yaml",
        f"clusters/onprem/project-policies/{key}-policies.yaml",
        *(f"projects/templates/{name}.yaml" for name in TEMPLATES),
    ]
    changing_quota = change.project and (
        not change.previous or change.previous.development != change.project.development
    )
    if changing_quota:
        paths.append(LIMIT_RANGE)
    headers = {"Authorization": f"Bearer {token.get_secret_value()}"}
    async with httpx.AsyncClient(
        base_url=f"https://api.github.com/repos/{repository}/", headers=headers, timeout=10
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
                    "headline": f"chore(projects): {change.action} {key}",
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
