"""Read the portal overlay, replica metrics and migration ledger independently."""

import asyncio
import logging
import re
import time

import httpx
import yaml

from ..cluster_config import PORTAL_MANIFEST
from ..db import migrations
from ..integrations import gitops
from ..integrations.prometheus import query_vector

OVERLAY = PORTAL_MANIFEST
COMPONENTS = ("portal-backend", "portal-frontend")
logger = logging.getLogger(__name__)


def targets(text):
    config = yaml.safe_load(text)
    result = {}
    for image in config["images"]:
        repo = image.get("newName", image["name"])
        name = image["name"].split("/")[-1]
        if (
            name in COMPONENTS
            and "@" not in repo
            and re.fullmatch(r"[a-f0-9]{40}", image.get("newTag", ""))
        ):
            result[name] = repo + ":" + image["newTag"]
    return {"namespace": config["namespace"], "images": result}


class PortalStatus:
    def __init__(self, ctx):
        self.ctx = ctx
        self.lock = asyncio.Lock()
        self.expires = 0
        self.cached = None

    async def desired(self):
        s = self.ctx.settings
        if not (s.gitops_repository and s.gitops_write_token):
            return None
        async with gitops.writer(
            s.gitops_repository,
            s.gitops_write_token,
            s.gitops_web_url if s.gitops_provider == "gitlab" else None,
        ) as repo:
            head, files = await repo.read([OVERLAY])
            return {"revision": head, **targets(files[OVERLAY])}

    async def schema(self):
        db = self.ctx.auth.memberships
        if not db:
            return None
        async with db.pool.connection() as conn:
            rows = await conn.execute("SELECT version FROM portal_migrations")
            applied = {r["version"] for r in await rows.fetchall()}
        required = [path.name for path in migrations()]
        return {"latest": required[-1].split("_")[0], "missing": len(set(required) - applied)}

    async def replicas(self):
        url = self.ctx.settings.prometheus_url
        if not url:
            return None
        metrics = {
            "desired": "spec_replicas",
            "ready": "status_replicas_ready",
            "updated": "status_replicas_updated",
        }
        stamp = time.time()
        async with httpx.AsyncClient(base_url=str(url).rstrip("/") + "/", timeout=5) as client:
            results = await asyncio.gather(
                *(
                    query_vector(
                        client,
                        "max by (namespace,deployment) (kube_deployment_"
                        + suffix
                        + '{deployment=~"portal-backend|portal-frontend"})',
                        stamp,
                    )
                    for suffix in metrics.values()
                )
            )
        counts = {}
        for field, rows in zip(metrics, results, strict=True):
            for row in rows:
                ns = row.metric["namespace"]
                counts.setdefault(ns, {}).setdefault(row.metric["deployment"], {})[field] = int(
                    row.value[1]
                )
        return counts

    async def read(self):
        async with self.lock:
            if time.monotonic() < self.expires:
                return self.cached

            async def probe(fn):
                try:
                    return await asyncio.wait_for(fn(), timeout=8)
                except Exception as exc:
                    logger.warning("Portal %s unavailable (%s)", fn.__name__, type(exc).__name__)
                    return None

            desired, schema, replicas = await asyncio.gather(
                *(probe(f) for f in (self.desired, self.schema, self.replicas))
            )
            self.cached = {
                "desired": desired,
                "schema": schema,
                "replicas": (replicas or {}).get(desired["namespace"], {}) if desired else {},
            }
            self.expires = time.monotonic() + 30
            return self.cached
