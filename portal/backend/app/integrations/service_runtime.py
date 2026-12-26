"""Keep literal settings in the overlay and versioned credentials in the target namespace."""

import base64
import hashlib
import json
import re
from typing import Annotated
from uuid import uuid4

from fastapi import HTTPException
from kubernetes.client.exceptions import ApiException
from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator

from .kubernetes import _TIMEOUT, _core_api

SECRET = "service-runtime"
Name = Annotated[str, Field(pattern=r"^[A-Z_][A-Z0-9_]{0,127}$")]


class Runtime(BaseModel):
    model_config = ConfigDict(extra="forbid")
    variables: dict[Name, str] = Field(default_factory=dict)
    # null retains a previously bound key. Clients can never supply a reference.
    secrets: dict[Name, SecretStr | None] = Field(default_factory=dict)

    @model_validator(mode="after")
    def valid(self):
        if self.variables.keys() & self.secrets.keys() or len(self.variables) + len(self.secrets) > 64:
            raise ValueError("Use at most 64 distinct names.")
        for name, value in self.variables.items():
            if re.search(r"(?:^|_)(?:PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|PRIVATE_KEY|ACCESS_KEY)$", name):
                raise ValueError("Use a secret for credentials.")
            if "\x00" in value or len(value.encode()) > 4096 or re.search(r"sha256:[0-9a-f]{64}", value):
                raise ValueError("Invalid variable.")
        for value in self.secrets.values():
            if value is not None:
                raw = value.get_secret_value()
                if not raw or "\x00" in raw or len(raw.encode()) > 16384:
                    raise ValueError("Invalid secret.")
        return self


def describe(service, entries):
    variables, refs = {}, {}
    for entry in entries:
        name = entry["name"]
        if name in variables or name in refs:
            raise ValueError
        if "value" in entry:
            variables[name] = entry["value"].replace("$$", "$")
        else:
            ref = entry["valueFrom"]["secretKeyRef"]
            if ref["name"] != SECRET or not re.fullmatch(
                re.escape(service) + r"\.[0-9a-f]{32}", ref["key"]
            ):
                raise ValueError
            refs[name] = ref["key"]
    return Runtime(variables=variables, secrets=dict.fromkeys(refs)), refs


def prepare(service, runtime, previous):
    _, refs = describe(service, previous)
    entries = [{"name": k, "value": v.replace("$", "$$")} for k, v in sorted(runtime.variables.items())]
    additions = {}
    for name, value in sorted(runtime.secrets.items()):
        if value is None:
            if name not in refs:
                raise HTTPException(422, "Enter a value for each new secret.")
            key = refs[name]
        else:
            key = f"{service}.{uuid4().hex}"
            additions[key] = base64.b64encode(value.get_secret_value().encode()).decode()
        entries.append({"name": name, "valueFrom": {"secretKeyRef": {"name": SECRET, "key": key}}})
    return entries, additions


def store(settings, ns, entries, additions):
    required = {item["valueFrom"]["secretKeyRef"]["key"] for item in entries if "valueFrom" in item}
    if not required:
        return
    try:
        with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
            obj = api.read_namespaced_secret(SECRET, ns, _request_timeout=_TIMEOUT)
            data = obj.data or {}
            if obj.type != "Opaque" or not required <= data.keys() | additions.keys():
                raise HTTPException(409, "Missing service secret. Enter replacement values in Settings.")
            if additions:
                api.patch_namespaced_secret(
                    SECRET,
                    ns,
                    [
                        {
                            "op": "test",
                            "path": "/metadata/resourceVersion",
                            "value": obj.metadata.resource_version,
                        },
                        {"op": "add", "path": "/data", "value": data | additions},
                    ],
                    _request_timeout=_TIMEOUT,
                )
    except ApiException as exc:
        raise HTTPException(
            409 if exc.status in (409, 422) else 503,
            "Check service-runtime permissions, capacity and project policy sync.",
        ) from None


def fingerprint(entries):
    # Only Git-visible settings participate. Never hash the credential itself.
    return hashlib.sha256(
        json.dumps(sorted(entries, key=lambda e: e["name"]), sort_keys=True).encode()
    ).hexdigest()


def deployed(container):
    entries = []
    for env in container.env or []:
        if env.value_from is None:
            entries.append({"name": env.name, "value": env.value or ""})
        elif ref := env.value_from.secret_key_ref:
            entries.append(
                {"name": env.name, "valueFrom": {"secretKeyRef": {"name": ref.name, "key": ref.key}}}
            )
        else:
            return None
    return fingerprint(entries)


def retire(settings, ns, service, keys):
    if not all(re.fullmatch(re.escape(service) + r"\.[0-9a-f]{32}", k) for k in keys):
        raise HTTPException(409, "Unexpected runtime key. Review service settings.")
    with _core_api(settings.kubernetes_mode, settings.kubeconfig) as api:
        obj = api.read_namespaced_secret(SECRET, ns, _request_timeout=_TIMEOUT)
        remove = set(keys) & (obj.data or {}).keys()
        if remove:
            api.patch_namespaced_secret(
                SECRET,
                ns,
                [
                    {
                        "op": "test",
                        "path": "/metadata/resourceVersion",
                        "value": obj.metadata.resource_version,
                    },
                    *[{"op": "remove", "path": "/data/" + key} for key in sorted(remove)],
                ],
                _request_timeout=_TIMEOUT,
            )
