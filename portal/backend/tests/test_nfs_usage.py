from contextlib import nullcontext
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import httpx
import pytest
from anyio import run

from app.integrations import nfs_usage as usage
from app.integrations import prometheus
from app.integrations import workspaces as ws


def test_filter_current_bound_claims(monkeypatch):
    alice = ws.identity("issuer", "alice")

    def claim(name, storage, volume, owner=None):
        labels = {ws.APP: ws.NAME, ws.INSTANCE: name, ws.OWNER: owner}
        return NS(
            metadata=NS(name=name, labels=labels, deletion_timestamp=None),
            status=NS(phase="Bound"),
            spec=NS(volume_name=volume, storage_class_name=storage),
        )

    name = "ws-" + str(uuid4())
    rows = [
        claim("project-storage", "nfs-project", "p1"),
        claim("shared-storage", "", "project-lab-shared"),
        claim(name, "nfs-workspace", "p2", alice),
        claim("ws-" + str(uuid4()), "nfs-workspace", "p3", ws.identity("issuer", "bob")),
        claim("ws-" + str(uuid4()), "nfs-workspace", "p4", alice),
    ]
    rows[-1].metadata.deletion_timestamp = "now"
    monkeypatch.setattr(usage.kubernetes, "_core_api", lambda *_: nullcontext(Mock()))
    monkeypatch.setattr(usage.kubernetes, "_pages", lambda *_: rows)
    assert usage.claims(Mock(), "project-lab-dev", alice) == {
        ("projects", "p1"): "project-storage",
        ("shared", ""): "shared-storage",
        ("workspaces", "p2"): name,
    }


@pytest.mark.parametrize("age", [10, 1000])
def test_metrics(monkeypatch, age):
    ns = "project-lab-dev"

    def metric(name, value, **labels):
        return prometheus.PrometheusSample(
            metric={"__name__": "platform_nfs_" + name, **labels}, value=(0, str(value))
        )

    samples = [
        metric("scan_timestamp_seconds", int(usage.time.time()) - age),
        metric("volume_used_bytes", 20, kind="projects", volume="pv", project_namespace=ns),
        metric("volume_used_bytes", 666, kind="projects", volume="pv", project_namespace="other"),
        metric("volume_used_bytes", 777, kind="projects", volume="old", project_namespace=ns),
        metric("shared_used_bytes", 0),
    ]
    query = AsyncMock(return_value=samples)
    monkeypatch.setattr(prometheus, "query_vector", query)
    visible = {("projects", "pv"): "project-storage", ("shared", ""): "shared-storage"}
    result = run(usage.read, "http://example.test", ns, visible)
    if age > 900:
        assert not result
    else:
        assert result["used"] == {"project-storage": 20, "shared-storage": 0}
    query.side_effect = httpx.ReadTimeout("timeout")
    assert run(usage.read, "http://example.test", ns, visible) == {}
