import json
from contextlib import nullcontext
from datetime import UTC, datetime
from unittest.mock import Mock

import pytest
import yaml
from fastapi import HTTPException

from app.api import pipeline_releases as r

PROJECT = "project-example"
DAG = PROJECT + "-check"
CODE = r.ROOT + "dev/" + DAG + ".py"


def snapshot(rev):
    entry = {
        "source": "airflow-dags",
        "revision": rev * 40,
        "images": {"api": {"private": True, "image": "registry.example/api@sha256:" + rev * 64}},
    }
    return {r.DEV: json.dumps({PROJECT: {"check": entry}}), CODE: f"# version {rev}\n"}


def initial():
    return {
        r.LIVE: yaml.safe_dump_all(
            [
                r.config("airflow-dags", {".airflowignore": "..*", "catalog.json": "{}"}),
                r.config("pipeline-images", {}),
                r.config("pipeline-accounts", {"accounts.json": "{}"}),
            ]
        ),
        r.PREVIOUS: "{}",
        r.PUBLISHERS: json.dumps(
            {
                PROJECT + "/airflow-dags": {
                    "uid": "dev",
                    "images": {"api": {"repository": "registry.example/api", "private": True}},
                }
            }
        ),
        **snapshot("a"),
    }


def test_promote_and_restore_exact_snapshot():
    files = initial()
    first, updates, before = r.plan(files, PROJECT, DAG, "prod", "dev")
    assert before is None and set(updates) == {r.LIVE, r.PORTAL, r.PREVIOUS}
    files.update(updates)
    assert json.loads(yaml.safe_load(files[r.PORTAL])["data"][PROJECT + ".prod.json"]) == {
        "uid": "prod",
        "dags": [DAG],
    }
    with pytest.raises(HTTPException):
        r.plan(files, PROJECT, DAG, "prod", None)
    files.update(snapshot("b"))
    second, changes, before = r.plan(files, PROJECT, DAG, "prod", "dev")
    assert first["target"] == before
    files.update(changes)
    files.update(snapshot("c"))
    with pytest.raises(HTTPException):
        r.plan(files, PROJECT, DAG, "recreated", None)
    restored, changes, before = r.plan(files, PROJECT, DAG, "prod", None)
    assert second["target"] == before
    assert restored["target"] == first["target"]
    assert changes[r.LIVE] == updates[r.LIVE]


@pytest.mark.parametrize(
    "key,old,new",
    [
        (r.DEV, "registry.example", "other.example"),
        (r.DEV, "airflow-dags", "manual"),
        (CODE, "# version a", "pod_task(storage=True)"),
        (r.PUBLISHERS, "dev", "stale"),
    ],
)
def test_invalid_source(key, old, new):
    files = initial()
    files[key] = files[key].replace(old, new)
    with pytest.raises(HTTPException):
        r.plan(files, PROJECT, DAG, "prod", "dev")


def test_only_latest_successful_version(monkeypatch):
    api = Mock()
    monkeypatch.setattr(r.airflow, "session", lambda *_: nullcontext(api))
    dev = ({}, datetime.now(UTC))
    info = {"description": "stamp", "latest_dag_version": {"id": "v2"}}

    def check(version, state):
        api.request.side_effect = [
            info,
            {
                "dag_runs": [
                    {"run_after": dev[1].isoformat(), "state": state, "dag_versions": [{"id": version}]}
                ]
            },
        ]
        r.verify_runtime(dev, None, DAG, "stamp", None)

    check("v2", "success")
    with pytest.raises(HTTPException):
        check("v1", "success")
    with pytest.raises(HTTPException):
        check("v2", "failed")
    api.request.side_effect = [{"description": "stamp"}, {"dag_runs": [{}]}]
    with pytest.raises(HTTPException):
        r.verify_runtime(None, ({}, None), DAG, "target", "stamp")
