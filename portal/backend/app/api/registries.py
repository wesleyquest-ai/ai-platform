"""Administrator-managed OCI profiles. Only opaque key references enter PostgreSQL."""

import asyncio
import base64
import logging
import re
from datetime import UTC, datetime
from ipaddress import ip_address
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from .. import catalog
from ..integrations import registry as oci
from ..integrations.kubernetes import _core_api
from ..services import audit
from ..services import registry as reg
from .dependencies import Context

log = logging.getLogger(__name__)


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0)


class Profile(Change):
    name: str = Field(pattern=r"^[a-z][a-z0-9-]{0,39}$")
    host: str = Field(max_length=253)
    path: str = Field(max_length=200)
    repository: str = Field(max_length=200)
    realm: str = Field(default="", max_length=500)
    username: str = Field(default="", max_length=255)
    token: SecretStr = Field(default=SecretStr(""), max_length=8192)
    default: bool = False


class Assignment(Change):
    dev: str = ""
    prod: str = ""
    path: str = Field(default="", max_length=200)


def check_host(host):
    if not re.fullmatch(r"[a-z0-9]+(?:[.-][a-z0-9-]+)*(?::[1-9][0-9]{0,4})?", host):
        raise HTTPException(422, "Use a registry hostname with optional port.")
    domain, _, port = host.partition(":")
    if "." not in domain or int(port or 443) > 65535 or domain.endswith(".localhost"):
        raise HTTPException(422, "Use a fully qualified registry hostname and valid port.")
    try:
        address = ip_address(domain)
    except ValueError:
        if domain.split(".")[-1].isdigit():
            raise HTTPException(422, "Invalid registry address.") from None
    else:
        if address.is_loopback or address.is_link_local or address.is_unspecified or address.is_multicast:
            raise HTTPException(422, "Invalid registry address.")


def check_path(path, repo):
    if not re.fullmatch(oci.REPOSITORY, "host/" + path.removesuffix("/")) or not (
        repo == path or (path.endswith("/") and repo.startswith(path))
    ):
        raise HTTPException(422, "Repository must match the exact path or a prefix ending in /.")


def validate(p):
    check_host(p.host)
    if p.realm:
        if not re.fullmatch(r"https://[a-z0-9.:-]+/[a-zA-Z0-9_./-]+", p.realm) or ".." in p.realm:
            raise HTTPException(422, "Use the exact HTTPS token URL without query or fragment.")
        check_host(urlsplit(p.realm).netloc)
    if not re.fullmatch(oci.REPOSITORY, p.host + "/" + p.repository):
        raise HTTPException(422, "Enter a test repository path without host, tag or digest.")
    path = p.path
    if "{project}" in path:
        if path.count("{project}") != 1:
            raise HTTPException(422, "Use one project placeholder.")
        match = re.fullmatch(
            re.escape(path).replace(re.escape("{project}"), r"project-[a-z0-9-]+")
            + (".+" if path.endswith("/") else ""),
            p.repository,
        )
        if not match:
            raise HTTPException(422, "Use a test repository matching the project template.")
        path = path.replace("{project}", "project-example")
        check_path(path, path + "example" if path.endswith("/") else path)
    else:
        check_path(path, p.repository)


def check_assignment(config, project, rule):
    if rule["path"] and not rule["dev"]:
        raise HTTPException(422, "Select a development registry to narrow the path.")
    for name in {rule["dev"], rule["prod"]} - {""}:
        profile = config["profiles"].get(name)
        if not profile:
            raise HTTPException(422, "Select an existing registry.")
        if rule["path"]:
            path = rule["path"]
            check_path(path, path + "example" if path.endswith("/") else path)
            check_path(profile["path"].replace("{project}", project), path)


def secret(settings, *args):
    try:
        with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
            return reg.source(api, *args)
    except Exception:
        raise HTTPException(
            503, "Check portal-registry-credentials and portal-registries permissions."
        ) from None


async def probe(settings, p, existing):
    validate(p)
    token = p.token.get_secret_value()
    if p.username or token:
        if not p.username or not token or ":" in p.username or any(ord(c) < 32 for c in p.username + token):
            raise HTTPException(422, "Supply both username and pull token.")
        auth = base64.b64encode(f"{p.username}:{token}".encode()).decode()
    else:
        if not existing or (existing["host"], existing["realm"]) != (p.host, p.realm):
            raise HTTPException(422, "New registry or token endpoint requires fresh credentials.")
        auth = (await asyncio.to_thread(secret, settings)).get(existing["ref"])
        if not auth:
            raise HTTPException(503, "Stored credentials missing. Enter new credentials.")
    async with oci.client_for(p.host + "/" + p.repository, auth, p.realm) as client:
        response = await client.get("tags/list", params={"n": 1})
        tags = response.raise_for_status().json().get("tags")
        if not isinstance(tags, list) or not tags or not isinstance(tags[0], str):
            raise HTTPException(422, "Choose a repository with at least one tag.")
        digest = await oci.digest(client, tags[0])
    return auth, digest


async def persist(store, revision, config, actor, action, target, project=None, **changes):
    async with store.pool.connection() as conn:
        await conn.execute(
            "INSERT INTO portal_registries(issuer) VALUES(%s) ON CONFLICT DO NOTHING", (store.issuer,)
        )
        result = await conn.execute(
            """UPDATE portal_registries SET config=%s,revision=revision+1,
            updated_at=now(), updated_by=%s WHERE issuer=%s AND revision=%s""",
            (Jsonb(config), actor, store.issuer, revision),
        )
        if not result.rowcount:
            raise HTTPException(409, "Registry configuration changed. Refresh and retry.")

        await audit.record(
            conn, store.issuer, actor, "registry", action, target, project, revision=revision + 1, **changes
        )


def router(ctx: Context):
    api = APIRouter(prefix="/admin/registries")
    Viewer = ctx.viewer
    store = ctx.auth.memberships

    async def current(request, user, change=None):
        ctx.require_operator(user)
        if change and (not ctx.auth.origin or request.headers.get("origin") != ctx.auth.origin):
            raise HTTPException(403, "Invalid request origin.")
        if not store:
            raise HTTPException(503, "Registry management requires a portal database.")
        revision, config = await reg.load(store)
        if change and change.revision != revision:
            raise HTTPException(409, "Registry configuration changed. Refresh and retry.")
        return revision, config

    @api.get("")
    async def index(request: Request, user: Viewer):
        revision, config = await current(request, user)
        return {
            **config,
            "revision": revision,
            "profiles": {
                name: {k: v for k, v in profile.items() if k != "ref"}
                for name, profile in config["profiles"].items()
            },
        }

    @api.post("/test")
    async def test(request: Request, user: Viewer, p: Profile):
        _, config = await current(request, user, p)
        _, digest = await probe(ctx.settings, p, config["profiles"].get(p.name))
        return {"digest": digest}

    @api.post("/save")
    async def save(request: Request, user: Viewer, p: Profile):
        revision, config = await current(request, user, p)
        old = config["profiles"].get(p.name)
        auth, digest = await probe(ctx.settings, p, old)
        ref = uuid4().hex if p.username else old["ref"]
        config["profiles"][p.name] = {
            **p.model_dump(include={"host", "path", "realm", "repository"}),
            "ref": ref,
            "verified": datetime.now(UTC).isoformat(),
        }
        if p.default:
            config["default"] = p.name
        elif config["default"] == p.name:
            config["default"] = ""
        for project, rule in config["projects"].items():
            check_assignment(config, project, rule)
        if p.username:
            await asyncio.to_thread(secret, ctx.settings, ref, auth)
        try:
            await persist(
                store,
                revision,
                config,
                user.id,
                "update" if old else "create",
                p.name,
                default=p.default,
                credentials_rotated=bool(p.username),
            )
        except HTTPException:
            if p.username:
                await asyncio.to_thread(secret, ctx.settings, ref, None)
            raise
        if old and old["ref"] != ref:
            try:
                await asyncio.to_thread(secret, ctx.settings, old["ref"], None)
            except HTTPException:
                log.warning("Registry credential cleanup pending for %s", p.name)
        return {"digest": digest}

    @api.get("/projects/{project}")
    def status(project: catalog.ProjectId, user: Viewer):
        ctx.require_operator(user)
        definition = ctx.definitions().get(project)
        if not definition:
            raise HTTPException(404, "Project not found.")
        return reg.live(ctx, project, definition.production)

    @api.post("/projects/{project}")
    async def assign(project: catalog.ProjectId, request: Request, user: Viewer, p: Assignment):
        revision, config = await current(request, user, p)
        if project not in ctx.definitions():
            raise HTTPException(404, "Project not found.")
        before = config["projects"].get(project, {})
        rule = p.model_dump(exclude={"revision"})
        check_assignment(config, project, rule)
        if any(rule.values()):
            config["projects"][project] = rule
        else:
            config["projects"].pop(project, None)
        await persist(
            store,
            revision,
            config,
            user.id,
            "assign",
            p.dev or p.prod or "default",
            project,
            before={k: before.get(k, "") for k in ("dev", "prod")},
            after={"dev": p.dev, "prod": p.prod},
        )
        return {"saved": True}

    return api
