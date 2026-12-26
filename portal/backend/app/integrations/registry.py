"""Read OCI tags only for the administrator-configured project registry."""

import asyncio
import base64
import json
import re
from contextlib import asynccontextmanager
from urllib.parse import urlsplit
from urllib.request import parse_http_list, parse_keqv_list

import httpx
from fastapi import HTTPException
from kubernetes.client.exceptions import ApiException

from .gitops import github_tls
from .kubernetes import _TIMEOUT, _core_api

TOKEN_URL = "platform.ai-platform.io/registry-token-url"
PROFILE = "platform.ai-platform.io/registry-profile"
TAG = r"[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}"
REPOSITORY = r"[a-z0-9][a-z0-9.-]*(?::[0-9]{1,5})?(?:/[a-z0-9]+(?:[._-]+[a-z0-9]+)*)+"
ACCEPT = ", ".join(
    [
        "application/vnd.oci.image.index.v1+json",
        "application/vnd.oci.image.manifest.v1+json",
        "application/vnd.docker.distribution.manifest.list.v2+json",
        "application/vnd.docker.distribution.manifest.v2+json",
    ]
)
MISSING = "Ask an administrator to configure service-pull for this environment."


def _access(settings, ns, repo=None):
    try:
        with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
            secret = api.read_namespaced_secret("service-pull", ns, _request_timeout=_TIMEOUT)
        scope = (secret.metadata.annotations or {}).get("platform.ai-platform.io/repository", "")
        if not re.fullmatch(REPOSITORY, scope.removesuffix("/")):
            raise HTTPException(503, MISSING)
        if repo is not None and not (repo == scope or (scope.endswith("/") and repo.startswith(scope))):
            raise HTTPException(403, "Image repository is outside this environment’s registry scope.")
        config = json.loads(base64.b64decode(secret.data[".dockerconfigjson"]))
        auth = config["auths"][scope.split("/")[0]]["auth"]
        if b":" not in base64.b64decode(auth, validate=True):
            raise ValueError
        notes = secret.metadata.annotations or {}
        managed = notes.get(PROFILE) and notes.get("platform.ai-platform.io/registry-mode") == "auto"
        return scope, auth, notes.get(TOKEN_URL, "") if managed else ""
    except (KeyError, ValueError, TypeError, ApiException) as exc:
        raise HTTPException(503, MISSING) from exc


def credentials(settings, ns, repo):
    if not re.fullmatch(REPOSITORY, repo):
        raise HTTPException(422, "Use registry/path without a tag or digest.")
    _, auth, token_url = _access(settings, ns, repo)
    return auth, token_url


async def repositories(settings, ns, after=""):
    scope, auth, token_url = await asyncio.to_thread(_access, settings, ns)
    if not scope.endswith("/"):
        return {"scope": scope, "items": [scope], "next": None, "available": True}

    host, prefix = scope.split("/", 1)
    if after and (not after.startswith(scope) or not re.fullmatch(REPOSITORY, after)):
        raise HTTPException(422, "Invalid repository cursor.")
    # Never forward registry-provided links or expose another team's cursor.
    cursor = after.split("/", 1)[1] if after else prefix
    try:
        async with asyncio.timeout(6), client_for(scope, auth, token_url, catalog=True) as client:
            response = await client.get("_catalog", params={"n": 100, "last": cursor})
            names = response.raise_for_status().json()["repositories"]
            if not isinstance(names, list) or not all(isinstance(n, str) for n in names):
                raise ValueError
            items = sorted(
                {
                    host + "/" + n
                    for n in names
                    if n.startswith(prefix)
                    and n > cursor
                    and len(host) + 1 + len(n) <= 255
                    and re.fullmatch(REPOSITORY, host + "/" + n)
                }
            )
            more = bool(
                items
                and names
                and items[-1] == host + "/" + names[-1]
                and ("next" in response.links or len(names) >= 100)
            )
            return {"scope": scope, "items": items, "next": items[-1] if more else None, "available": True}
    except (HTTPException, TimeoutError):
        # Pull-only accounts frequently cannot enumerate the registry.
        return {"scope": scope, "items": [], "next": None, "available": False}


@asynccontextmanager
async def connection(settings, ns, repo):
    auth, token_url = await asyncio.to_thread(credentials, settings, ns, repo)
    async with client_for(repo, auth, token_url) as client:
        yield client


@asynccontextmanager
async def client_for(repo, auth, token_url="", *, catalog=False):
    host, name = repo.split("/", 1)
    base = f"https://{host}/v2/"
    async with httpx.AsyncClient(
        base_url=base if catalog else base + name + "/", timeout=8, verify=github_tls(), trust_env=False
    ) as client:
        try:
            result = await client.get("_catalog" if catalog else "tags/list", params={"n": 1})
            client.headers["Authorization"] = "Basic " + auth
            if result.status_code == 401:
                scheme, _, fields = result.headers.get("www-authenticate", "").partition(" ")
                if scheme.lower() == "basic":
                    yield client
                    return
                params = parse_keqv_list(parse_http_list(fields))
                realm = params.get("realm", "")
                url = urlsplit(realm)
                if (
                    scheme.lower() != "bearer"
                    or url.scheme != "https"
                    or (realm != token_url if token_url else url.netloc != host)
                    or url.username is not None
                    or not realm.isascii()
                    or any(ord(c) < 33 or c == chr(92) for c in realm)
                    or url.query
                    or url.fragment
                ):
                    raise HTTPException(502, "Unsupported registry authentication endpoint.")
                response = await client.get(
                    realm,
                    params={
                        "service": params.get("service", host),
                        "scope": "registry:catalog:*" if catalog else f"repository:{name}:pull",
                    },
                )
                data = response.raise_for_status().json()
                client.headers["Authorization"] = "Bearer " + (data.get("token") or data["access_token"])
            else:
                result.raise_for_status()
            yield client
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in (401, 403):
                raise HTTPException(
                    403, "Registry access denied. Check this environment’s pull credentials."
                ) from None
            if exc.response.status_code == 404:
                raise HTTPException(404, "Image not found or inaccessible in this repository.") from None
            raise HTTPException(
                502, "Registry unavailable. Check the repository and read permission."
            ) from None
        except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError) as exc:
            raise HTTPException(
                502, "Registry unavailable. Check the repository and read permission."
            ) from exc


async def digest(client, tag):
    if not re.fullmatch(TAG, tag) and not re.fullmatch(r"sha256:[0-9a-f]{64}", tag):
        raise HTTPException(422, "Invalid image tag.")
    result = await client.head("manifests/" + tag, headers={"Accept": ACCEPT})
    result.raise_for_status()
    value = result.headers["docker-content-digest"]
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", value):
        raise HTTPException(502, "Expected a SHA-256 registry digest.")
    return value


async def verify(settings, ns, repo, tag, target):
    async with connection(settings, ns, repo) as client:
        if await digest(client, tag or target) != target:
            if not tag:
                raise HTTPException(409, "Registry returned a different image digest.")
            raise HTTPException(409, "Image tag changed. Refresh versions and review again.")


async def versions(settings, ns, repo, after):
    async with connection(settings, ns, repo) as client:
        query = {"n": 16}
        if after:
            query["last"] = after
        result = await client.get("tags/list", params=query)
        tags = result.raise_for_status().json().get("tags") or []
        page = tags[:15]
        values = await asyncio.gather(*(digest(client, t) for t in page))
        groups = {}
        for tag, value in zip(page, values, strict=True):
            groups.setdefault(value, []).append(tag)
        return {
            "items": [{"digest": k, "tags": v} for k, v in groups.items()],
            "next": page[-1] if page and (len(tags) > 15 or "next" in result.links) else None,
        }
