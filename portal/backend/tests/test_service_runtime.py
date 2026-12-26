import json
from contextlib import nullcontext
from types import SimpleNamespace as NS
from unittest.mock import Mock

import pytest
from fastapi import HTTPException
from kubernetes import client
from pydantic import ValidationError
from test_service_settings import KEY, PATH, SPEC, URL

from app.api import service_settings, services
from app.integrations import service_runtime as runtime


def test_round_trip_and_rotation(monkeypatch):
    initial = runtime.Runtime(
        variables={"TEXT": "$(API_KEY) costs $$"}, secrets={"API_KEY": "private-data"}
    )
    entries, added = runtime.prepare("sample", initial, [])
    key = next(iter(added))
    files = services.manifests(KEY, "prod", SPEC, URL, entries=entries)
    assert "private-data" not in json.dumps(files)
    assert added[key] not in json.dumps(files)
    assert "service-runtime" in files[PATH]
    assert service_settings.original(files, KEY, "prod", "sample", PATH, URL) == SPEC
    current = service_settings.environment(files[PATH])
    assert current[0]["value"] == "$$(API_KEY) costs $$$$"
    plan, refs = runtime.describe("sample", current)
    assert plan.variables == initial.variables
    assert plan.secrets == {"API_KEY": None}
    assert refs == {"API_KEY": key}
    assert runtime.prepare("sample", plan, current) == (entries, {})
    new, values = runtime.prepare("sample", initial, current)
    assert key not in values
    assert runtime.fingerprint(new) != runtime.fingerprint(entries)
    container = client.V1Container(
        name="app",
        env=[
            client.V1EnvVar(name="TEXT", value=current[0]["value"]),
            client.V1EnvVar(
                name="API_KEY",
                value_from=client.V1EnvVarSource(
                    secret_key_ref=client.V1SecretKeySelector(name=runtime.SECRET, key=key)
                ),
            ),
        ],
    )
    assert runtime.deployed(container) == runtime.fingerprint(entries)
    api = Mock()
    settings = NS(kubernetes_mode="test", kubeconfig=None)
    obj = NS(data={"other.key": "other"}, type="Opaque", metadata=NS(resource_version="42"))
    api.read_namespaced_secret.return_value = obj
    monkeypatch.setattr(runtime, "_core_api", lambda *_: nullcontext(api))
    with pytest.raises(HTTPException):
        runtime.store(settings, "sample-prod", entries, {})
    runtime.store(settings, "sample-prod", entries, added)
    name, ns, patch = api.patch_namespaced_secret.call_args.args
    assert (name, ns) == ("service-runtime", "sample-prod")
    assert patch[0] == {"op": "test", "path": "/metadata/resourceVersion", "value": "42"}
    assert patch[1]["value"] == obj.data | added
    obj.data.update(added)
    runtime.retire(settings, ns, "sample", [key])
    assert api.patch_namespaced_secret.call_args.args[2][1] == {"op": "remove", "path": "/data/" + key}
    with pytest.raises(HTTPException):
        runtime.retire(settings, ns, "other", [key])
    with pytest.raises(HTTPException):
        runtime.prepare("sample", plan, [])
    with pytest.raises(ValueError):
        runtime.describe("other", entries)


@pytest.mark.parametrize(
    "bad",
    [
        {"variables": {"TOKEN": "private"}},
        {"variables": {"A": "a"}, "secrets": {"A": "b"}},
        {"secrets": {"INVALID NAME": "a"}},
        {"secrets": {"NAME": ""}},
        {"secrets": {"KEY": {"secretKeyRef": {"name": "service-pull"}}}},
        {"variables": {"VAR": "a\x00b"}},
    ],
)
def test_invalid_input(bad):
    with pytest.raises(ValidationError):
        runtime.Runtime(**bad)
