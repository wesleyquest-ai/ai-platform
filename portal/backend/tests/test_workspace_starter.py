from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.integrations import workspaces as w

BASE = {"name": "demo", "image": "python", "cpu": 500, "memory": 1024, "gpu": 0, "home": 10}
URL = "https://github.com/team/catalog"


def test_starter_roundtrip():
    for fields in (
        {},
        {"starter": "fastapi"},
        {"starter": "fastapi", "repository": URL},
        {"starter": "git", "repository": URL},
    ):
        options = w.Options(**BASE, **fields)
        meta = w.claim_manifest(w.identity("issuer", "alice"), options)["metadata"]
        assert w.Options.model_validate_json(meta["annotations"][w.SPEC]) == options
        home = SimpleNamespace(metadata=SimpleNamespace(**meta, uid="uid"))
        _, deployment = w.workloads(home, options, "image")
        editor = deployment["spec"]["template"]["spec"]["containers"][0]
        if options.starter == "fastapi":
            assert editor["command"] == ["start-fastapi"]
            assert editor["args"][:2] == [options.repository, "--auth"]
        else:
            assert editor["command"] == ["code-server"]


@pytest.mark.parametrize(
    "changes",
    [
        {"starter": "unknown"},
        {"starter": "git"},
        {"repository": URL},
        {"starter": "fastapi", "image": "other"},
        {"starter": "fastapi", "repository": "https://gitlab.com/team/app"},
        {"starter": "git", "repository": "https://secret@github.com/team/app"},
        {"starter": "git", "repository": URL + "?token=secret"},
        {"starter": "git", "repository": URL + ";echo"},
    ],
)
def test_invalid_starter(changes):
    with pytest.raises(ValidationError):
        w.Options.model_validate({**BASE, **changes})
