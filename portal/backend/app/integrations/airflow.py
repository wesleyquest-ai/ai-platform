"""Airflow v2 API. Each credential is restricted to one project environment's reviewed DAGs."""

import hashlib
import json
import re
import threading
import time
from contextlib import contextmanager
from datetime import datetime
from urllib.parse import quote

import httpx
from fastapi import HTTPException
from kubernetes.client.exceptions import ApiException
from kubernetes.config import ConfigException
from urllib3.exceptions import HTTPError

from . import kubernetes
from .pod_logs import redact

_tokens = {}
_lock = threading.Lock()
UNAVAILABLE = "Airflow is unavailable. Check the pipeline connection."
RUN_ID = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.:+~-]{0,249}")


def connection(settings, project, env="dev"):
    key = project + (".prod" if env == "prod" else "")
    try:
        cfg = json.loads((settings.pipelines_dir / key).read_text())
        # A projected ConfigMap overrides the legacy list, including an explicitly empty list.
        catalog = settings.pipelines_dir / (key + ".json")
        if catalog.is_file():
            entry = json.loads(catalog.read_text())
            if entry["uid"] != cfg["uid"]:
                raise HTTPException(409, "Reconnect pipelines for this environment.")
            cfg["dags"] = entry["dags"]
        host = settings.origin.host if settings.origin else ""
        prefix = {"dev": "airflow.dev", "prod": "airflow"}[env]
        if (
            not host.startswith("portal.")
            or cfg["url"] != f"https://{prefix}.{host.removeprefix('portal.')}"
        ):
            raise ValueError
        if not isinstance(cfg["dags"], list) or not all(
            re.fullmatch(project + r"-[a-z][a-z0-9-]{0,49}", dag) for dag in cfg["dags"]
        ):
            raise ValueError
        with kubernetes._core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
            meta = api.read_namespace(project + "-" + env, _request_timeout=kubernetes._TIMEOUT).metadata
        if meta.uid != cfg["uid"] or meta.deletion_timestamp:
            raise HTTPException(409, "Reconnect pipelines for this environment.")
        cfg["environment"] = env
        return cfg, meta.creation_timestamp
    except FileNotFoundError:
        return None, None
    except (ApiException, ConfigException, HTTPError, OSError, KeyError, ValueError, TypeError) as exc:
        raise HTTPException(503, UNAVAILABLE) from exc


def credential_key(cfg):
    return (cfg["url"], cfg["username"], hashlib.sha256(cfg["password"].encode()).digest())


# A short, bounded cache per replica. Callers revalidate membership, UID and DAG before every hit.
_snapshots = {}
_read_locks = [threading.Lock() for _ in range(32)]
_token_locks = [threading.Lock() for _ in range(32)]


def recent(cfg, dag, created):
    with session(cfg, dag) as client:
        return client.recent(created)


def snapshot(cfg, dag, created):
    key = (credential_key(cfg), cfg["uid"], created, dag)
    with _read_locks[hash(key) % len(_read_locks)]:
        with _lock:
            cached = _snapshots.get(key)
            if cached and cached[0] > time.monotonic():
                return cached[1]
        result = recent(cfg, dag, created)
        with _lock:
            if len(_snapshots) >= 512:
                _snapshots.pop(next(iter(_snapshots)))
            _snapshots[key] = (time.monotonic() + 4, result)
        return result


def authenticate(client, cfg):
    key = credential_key(cfg)
    # Concurrent summaries share a short-lived token without serializing unrelated credentials.
    with _token_locks[hash(key) % len(_token_locks)]:
        return _token(client, cfg, key)


def _token(client, cfg, key):
    with _lock:
        now = time.monotonic()
        entry = _tokens.get(key)
        if entry and entry[0] > now:
            return entry[1]
        for old in [k for k, (expiry, _) in _tokens.items() if expiry <= now]:
            del _tokens[old]
    result = client.post("/auth/token", json={k: cfg[k] for k in ("username", "password")})
    result.raise_for_status()
    token = result.json()["access_token"]
    with _lock:
        _tokens[key] = (now + 120, token)
    return token


@contextmanager
def session(cfg, dag):
    if not cfg or dag not in cfg["dags"]:
        raise HTTPException(404, "Pipeline not found.")
    try:
        with httpx.Client(base_url=cfg["url"], timeout=httpx.Timeout(10, connect=3)) as client:
            token = authenticate(client, cfg)
            client.headers.update({"Authorization": "Bearer " + token, "Accept": "application/json"})
            yield Pipeline(client, dag)
    except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(503, UNAVAILABLE) from exc


class Pipeline:
    def __init__(self, client, dag):
        self.client = client
        self.path = "/api/v2/dags/" + dag

    def request(self, suffix="", *, params=None, body=None, patch=False):
        method = "PATCH" if patch else "GET" if body is None else "POST"
        with self.client.stream(method, self.path + suffix, params=params, json=body) as response:
            if response.status_code == 404:
                raise HTTPException(404, "Pipeline, run or task unavailable.")
            if response.status_code == 409:
                raise HTTPException(409, "Run already submitted. Refresh the history.")
            response.raise_for_status()
            data = bytearray()
            for chunk in response.iter_bytes(65536):
                data.extend(chunk)
                if len(data) > 2_097_152:
                    raise HTTPException(502, "Airflow response too large.")
            return json.loads(data)

    def paused(self):
        dag = self.request()
        return dag["is_paused"] or dag.get("is_stale", False) or dag.get("has_import_errors", False)

    def schedule(self):
        dag = self.request()
        broken = bool(dag.get("is_stale") or dag.get("has_import_errors"))
        paused = dag["is_paused"] or broken
        stamp = dag.get("description") or ""
        return dict(
            paused=paused,
            broken=broken,
            stamp=stamp if not broken and re.fullmatch("[a-f0-9]{64}", stamp) else None,
            schedule=(dag.get("timetable_summary") or "")[:160],
            next_run=None if paused else dag.get("next_dagrun_run_after"),
        )

    def recent(self, created):
        page = self.request(
            "/dagRuns", params={"order_by": "-run_after", "limit": 8, "run_after_gte": created.isoformat()}
        )
        return {
            **self.schedule(),
            "runs": [summary(row) for row in page["dag_runs"][:8] if current(row, created)],
        }

    def history(self, created, offset):
        page = self.request(
            "/dagRuns",
            params={
                "order_by": "-run_after",
                "limit": 16,
                "offset": offset,
                "run_after_gte": created.isoformat(),
            },
        )
        rows = page["dag_runs"]
        runs = [summary(row) for row in rows[:15] if current(row, created)]
        failed = next((r for r in runs if r["state"] == "failed"), None)
        if offset or (len(rows) > 15 and not failed):
            failed = self.latest_failure(created)
        return {**self.schedule(), "more": len(rows) > 15, "runs": runs, "latest_failed": failed}

    def latest_failure(self, created):
        # A failed shortcut lookup must not prevent reading the selected page.
        try:
            latest = self.request(
                "/dagRuns",
                params={
                    "order_by": "-run_after",
                    "limit": 1,
                    "state": "failed",
                    "run_after_gte": created.isoformat(),
                },
            )
            for item in latest["dag_runs"][:1]:
                if item["state"] == "failed" and current(item, created):
                    return summary(item)
        except (HTTPException, httpx.HTTPError, ValueError, TypeError, KeyError):
            return None

    def start(self, request_id):
        if self.paused():
            raise HTTPException(409, "Pipeline paused or unavailable. Contact the platform administrator.")
        try:
            result = self.request(
                "/dagRuns", body={"dag_run_id": "portal__" + str(request_id), "logical_date": None}
            )
        except httpx.TransportError as exc:
            raise HTTPException(503, "Submission uncertain. Check run history before retrying.") from exc
        return summary(result)

    def lookup(self, run, created):
        if not RUN_ID.fullmatch(run):
            raise HTTPException(404, "Run not found.")
        path = "/dagRuns/" + quote(run, safe="")
        item = self.request(path)
        if not current(item, created) or item["dag_run_id"] != run:
            raise HTTPException(404, "Run not found.")
        return path, summary(item)

    def run_path(self, run, created):
        return self.lookup(run, created)[0]

    def graph(self):
        data = self.request("/tasks")
        nodes = data["tasks"]
        if len(nodes) > 100 or data.get("total_entries", len(nodes)) > len(nodes):
            raise HTTPException(422, "Graph exceeds 100 tasks.")
        return {
            "nodes": [{"id": node["task_id"], "next": node["downstream_task_ids"] or []} for node in nodes]
        }

    def tasks(self, path):
        result = self.request(path + "/taskInstances", params={"limit": 100})
        tasks = [
            {
                "id": row["task_id"],
                "state": row["state"] or "pending",
                "attempt": row["try_number"],
                "index": row["map_index"],
                "duration": row.get("duration"),
            }
            for row in result["task_instances"]
        ]
        return {"tasks": tasks, "more": result["total_entries"] > len(tasks)}

    def logs(self, path, task, attempt, index):
        if not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]{0,249}", task):
            raise HTTPException(404, "Task not found.")
        suffix = f"{path}/taskInstances/{task}/logs/{attempt}"
        lines = []
        size = 0
        # Airflow streams structured log records. Never return its source paths or credentials.
        with self.client.stream(
            "GET",
            self.path + suffix,
            params={"map_index": index},
            headers={"Accept": "application/x-ndjson"},
        ) as response:
            if response.status_code == 404:
                raise HTTPException(404, "No logs available for this attempt yet.")
            response.raise_for_status()
            buffer = bytearray()
            for chunk in response.iter_bytes(8192):
                buffer.extend(chunk)
                if len(buffer) > 512 * 1024:
                    break
            truncated = len(buffer) > 512 * 1024
            records = buffer.splitlines()
            source = False
            for line in records[:-1] if truncated else records:
                if not line.strip():
                    continue
                record = json.loads(line)
                message = str(record.get("event", ""))
                if message.startswith("::group::Log message source"):
                    source = True
                if source:
                    source = message != "::endgroup::"
                    continue
                if record.get("timestamp"):
                    message = f"{record['timestamp']}  {message}"
                size += len(message)
                if size > 64000:
                    truncated = True
                    break
                lines.append(message)
        return {"text": redact("\n".join(lines)), "truncated": truncated}


def current(row, created):
    return all(
        datetime.fromisoformat(row[k]) >= created
        for k in ("run_after", "queued_at", "start_date")
        if row.get(k)
    ) and bool(row.get("run_after"))


def summary(row):
    return {
        "id": row["dag_run_id"],
        "state": row["state"],
        "time": row["run_after"],
        "type": row.get("run_type"),
        "duration": row.get("duration"),
    }
