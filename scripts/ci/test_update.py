"""Exercise image promotion using disposable source and GitOps repositories."""

import os
import runpy
import subprocess
import tempfile
from pathlib import Path

import yaml

script = runpy.run_path(str(Path(__file__).with_name("update-portal.py")))
git, publish = script["git"], script["publish"]
original = Path.cwd()
prefix = "registry.example.test/team/ai-platform"


def init(path):
    git("init", "-b", "main", str(path))
    git("config", "user.name", "test", cwd=path)
    git("config", "user.email", "test@localhost", cwd=path)


def commit(repo):
    git("add", ".", cwd=repo)
    git("commit", "-m", "test", cwd=repo)
    return git("rev-parse", "HEAD", cwd=repo)


def check(tmp):
    source = tmp / "source"
    target = tmp / "target"
    init(source)
    init(target)
    (source / "portal/frontend").mkdir(parents=True)
    app = source / "portal/frontend/version"
    app.write_text("one")
    first = commit(source)
    overlay = target / script["OVERLAY"]
    overlay.mkdir(parents=True)
    images = {}
    for name in ("frontend", "backend"):
        image = f"{prefix}/portal-{name}"
        images[name] = image
        (overlay / f"{name}.yaml").write_text(
            yaml.safe_dump(
                dict(
                    apiVersion="apps/v1",
                    kind="Deployment",
                    metadata={"name": f"portal-{name}"},
                    spec={
                        "template": {
                            "spec": {"containers": [{"name": name, "image": image}]}
                        }
                    },
                )
            )
        )
    manifest = target / script["MANIFEST"]
    manifest.write_text(
        "resources: [frontend.yaml, backend.yaml]\nimages:\n"
        + "".join(
            f'  - name: {image}\n    newTag: "{first}"\n' for image in images.values()
        )
    )
    commit(target)
    remote = tmp / "remote.git"
    git("clone", "--bare", str(target), str(remote))
    git("clone", str(source), str(tmp / "checkout"))
    os.chdir(tmp / "checkout")
    app.write_text("two")
    second = commit(source)
    git("pull", "--ff-only")
    args = (remote.as_uri(), prefix, second, ["frontend"], os.environ)
    publish(*args)

    def tags():
        content = git("show", "main:" + str(script["MANIFEST"]), cwd=remote)
        return [i["newTag"] for i in yaml.safe_load(content)["images"]]

    assert tags() == [second, first]
    publish(*args)
    publish(remote.as_uri(), prefix, second, ["frontend", "backend"], os.environ)
    assert tags() == [second, second]
    git("checkout", first)
    try:
        publish(remote.as_uri(), prefix, first, ["frontend"], os.environ)
    except subprocess.CalledProcessError:
        assert tags() == [second, second]
    else:
        raise AssertionError("Accepted stale release")
    print("Component selection, combined update, no-op and rollback protection passed.")


with tempfile.TemporaryDirectory() as folder:
    try:
        check(Path(folder))
    finally:
        os.chdir(original)
