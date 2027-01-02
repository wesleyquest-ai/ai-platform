import subprocess

import pytest
from fastapi import HTTPException
from pydantic import SecretStr, ValidationError

from app.core.config import Settings
from app.integrations.gitlab import GitLab


def test_gitlab_settings():
    for url in [None, "http://example.org", "https://token@example.org", "https://example.org/path"]:
        with pytest.raises(ValidationError):
            Settings(_env_file=None, gitops_provider="gitlab", gitops_base_url=url)
    cfg = Settings(
        _env_file=None,
        gitops_provider="gitlab",
        gitops_base_url="https://git.test:8443",
        gitops_repository="team/platform/gitops",
    )
    assert cfg.gitops_web_url == "https://git.test:8443/team/platform/gitops"


@pytest.mark.anyio
@pytest.mark.parametrize("anyio_backend", ["asyncio"])
async def test_gitlab_fast_forward(tmp_path, anyio_backend):
    repo = tmp_path / "repo.git"
    subprocess.run(["git", "init", "--bare", "-b", "main", repo], check=True)

    def session(name):
        path = tmp_path / name
        path.mkdir()
        client = GitLab((tmp_path / "repo").as_uri(), SecretStr("test"), str(path))
        assert client.env["GIT_ALLOW_PROTOCOL"] == "https"
        client.env["GIT_ALLOW_PROTOCOL"] = "file"
        return client

    seed = session("seed")
    seed.git("init", "--bare")
    tree = seed.git("mktree").strip()
    first = seed.git("commit-tree", tree, "-m", "init").strip()
    seed.git("push", str(repo), first + ":refs/heads/main")
    a, b = session("a"), session("b")
    head, files = await a.read(["projects/a.yaml"])
    assert files == {"projects/a.yaml": None}
    await b.read(["pool"])
    receipt = await a.write(head, {"projects/a.yaml": "hello\n", "pool": "data"}, "add", "actor")
    assert await session("ahead").contains(first, receipt["commit"])
    assert not await session("behind").contains(receipt["commit"], first)
    assert receipt["url"].endswith("/-/commit/" + receipt["commit"])
    with pytest.raises(HTTPException) as stale:
        await b.write(head, {"pool": "stale"}, "stale", "actor")
    assert stale.value.status_code == 409
    c = session("c")
    head, files = await c.read(["projects/a.yaml", "pool"])
    assert files == {"projects/a.yaml": "hello\n", "pool": "data"}
    assert set(await c.tree_files(head)) == {"projects/a.yaml", "pool"}
    assert await c.tree_files(first) == {}
    await c.write(head, {"projects/a.yaml": None, "pool": "updated"}, "delete", "actor")
    _, files = await session("d").read(["projects/a.yaml", "pool"])
    assert files == {"projects/a.yaml": None, "pool": "updated"}

    # Simulate a transient fetch and a lost response after the server accepted the push.
    from app.integrations import git_confirmation

    e = session("e")
    git = e.git
    calls = []

    def interrupted(*args, **kwargs):
        calls.append(args[0])
        if args[0] == "fetch" and calls.count("fetch") == 1:
            raise subprocess.TimeoutExpired("git", 20)
        output = git(*args, **kwargs)
        if args[0] == "push":
            raise subprocess.TimeoutExpired("git", 20)
        return output

    e.git = interrupted
    head, _ = await e.read(["pool"])
    assert calls.count("fetch") == 2
    with git_confirmation.operation("op"):
        receipt = await e.write(head, {"pool": "final"}, "update", "actor")
    assert calls.count("push") == 1
    assert await session("f").confirm("Portal-Operation: op") == receipt["commit"]
    assert await session("g").confirm("Portal-Operation: other") is None
