import base64
import json
from contextlib import nullcontext
from types import SimpleNamespace as NS
from unittest.mock import Mock

import pytest

from app.services import registry as r


def secret(notes=None, data=None):
    return NS(
        type="kubernetes.io/dockerconfigjson",
        metadata=NS(
            annotations=notes,
            labels={"app.kubernetes.io/name": "portal-service-registry"},
            resource_version="8",
            deletion_timestamp=None,
        ),
        data=data or r.EMPTY,
    )


def test_rotate_and_remove(monkeypatch, tmp_path):
    path = tmp_path / "config.json"
    monkeypatch.setattr(r, "CONFIG", path)
    api = Mock()
    monkeypatch.setattr(r, "_core_api", lambda *_: nullcontext(api))
    ctx = NS(
        settings=NS(kubernetes_mode="in-cluster", kubeconfig=None),
        definitions=lambda: {
            "project-a": NS(production=True),
            "project-b": NS(production=None),
            "project-c": NS(production=None),
        },
    )
    targets = {f"project-{k}": secret({"other": "keep"}) for k in ["a-dev", "a-prod", "b-dev", "c-dev"]}
    api.read_namespaced_secret.side_effect = lambda name, ns, **kw: targets[ns]

    def patch(name, ns, ops, **kw):
        assert name == "service-pull"
        assert ops[0] == {"op": "test", "path": "/metadata/resourceVersion", "value": "8"}
        targets[ns].metadata.annotations = ops[1]["value"]
        targets[ns].data = ops[2]["value"]

    api.patch_namespaced_secret.side_effect = patch
    r.sync(ctx)
    api.read_namespaced_secret.assert_not_called()
    rules = {"*": "host.test/{project}/", "project-b": "host.test/single", "project-c": None}
    for token in ("old", "new"):
        auth = base64.b64encode(f"user:{token}".encode()).decode()
        path.write_text(json.dumps({"auth": auth, "scopes": rules}))
        r.sync(ctx)
        for ns in ["project-a-dev", "project-a-prod", "project-b-dev"]:
            s = targets[ns]
            assert json.loads(base64.b64decode(s.data[r.KEY])) == {"auths": {"host.test": {"auth": auth}}}
            assert s.metadata.annotations == {
                "other": "keep",
                r.MODE: "auto",
                r.SCOPE: "host.test/single" if ns == "project-b-dev" else "host.test/project-a/",
            }
        assert targets["project-c-dev"].data == r.EMPTY
        api.patch_namespaced_secret.reset_mock()
        r.sync(ctx)
        api.patch_namespaced_secret.assert_not_called()
    path.write_text(json.dumps({"auth": None, "scopes": {}}))
    r.sync(ctx)
    assert all(s.data == r.EMPTY and r.SCOPE not in s.metadata.annotations for s in targets.values())


def test_manual_and_foreign_secrets():
    api = Mock()
    foreign = secret()
    foreign.metadata.labels = {}
    for s in [
        foreign,
        secret({r.MODE: "manual"}),
        secret({r.SCOPE: "host.test/manual"}),
        secret(data={r.KEY: "private"}),
    ]:
        api.read_namespaced_secret.return_value = s
        r.reconcile(api, "project-a-dev", "host.test/app", {r.KEY: "new"})
    api.patch_namespaced_secret.assert_not_called()


@pytest.mark.parametrize(
    "rules",
    [{"*": "host.test/"}, {"*": "{project}.test/img"}, {"*": "host.test/a", "project-b": "other.test/b"}],
)
def test_reject_invalid_rules(monkeypatch, tmp_path, rules):
    path = tmp_path / "config.json"
    monkeypatch.setattr(r, "CONFIG", path)
    path.write_text(json.dumps({"auth": "dTpw", "scopes": rules}))
    with pytest.raises(ValueError):
        r.read_config()


def test_profiles_and_production_override(monkeypatch, tmp_path):
    monkeypatch.setattr(r, "CONFIG", tmp_path / "none")
    api = Mock()
    monkeypatch.setattr(r, "_core_api", lambda *_: nullcontext(api))
    monkeypatch.setattr(r, "source", lambda api: {"one": "dTpw", "two": "dTpx"})
    ctx = NS(
        settings=NS(kubernetes_mode="in-cluster", kubeconfig=None),
        definitions=lambda: {"project-a": NS(production=True)},
    )
    config = {
        "profiles": {
            "dev": {"host": "registry.example.org", "path": "team/{project}/", "ref": "one", "realm": ""},
            "prod": {
                "host": "prod.example.org",
                "path": "team/",
                "ref": "two",
                "realm": "https://git.example.org/jwt/auth",
            },
        },
        "default": "dev",
        "projects": {"project-a": {"prod": "prod"}},
    }
    api.read_namespaced_secret.side_effect = lambda *args, **kw: secret()
    r.sync(ctx, config)
    dev, prod = api.patch_namespaced_secret.call_args_list
    assert dev.args[2][1]["value"][r.SCOPE] == "registry.example.org/team/project-a/"
    assert prod.args[2][1]["value"][r.TOKEN_URL] == "https://git.example.org/jwt/auth"
    assert json.loads(base64.b64decode(prod.args[2][2]["value"][r.KEY]))["auths"] == {
        "prod.example.org": {"auth": "dTpx"}
    }
    scopes = {"project-a": "legacy.test/image"}
    assert r.selection(config, scopes, "project-a", "dev") == ("", "legacy.test/image")
    assert r.selection(config, scopes, "project-a", "prod") == ("prod", "prod.example.org/team/")
    config["projects"]["project-a"] = {"dev": "dev", "path": "team/project-a/demo"}
    assert r.selection(config, scopes, "project-a", "prod") == (
        "dev",
        "registry.example.org/team/project-a/demo",
    )
