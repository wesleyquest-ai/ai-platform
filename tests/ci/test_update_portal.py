"""Exercise image promotion using disposable source and GitOps repositories."""

import os
import runpy
import subprocess
import tempfile
from pathlib import Path

import yaml

script = runpy.run_path(str(Path(__file__).resolve().parents[2] / "scripts/ci/update_portal_images.py"))
git, update = script["git"], script["update"]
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
    (source / "portal/backend/app").mkdir(parents=True)
    (target / "projects").mkdir()
    (target / "projects/render.py").touch()
    for name in ("cluster_config.py", "project_renderer.py", "storage_config.py", "service_renderer.py"):
        for directory in (target / "projects", source / "portal/backend/app"):
            (directory / name).write_text("version = 1")
    first = commit(source)
    overlay = target / script["OVERLAY"]
    assert overlay.relative_to(target) == Path("apps/portal/overlays/main")
    overlay.mkdir(parents=True)
    api = target / "clusters/main/installer-api"
    api.parent.mkdir(parents=True)
    api.write_text("12")
    images = {}
    for name in ("frontend", "backend"):
        image = f"{prefix}/portal-{name}"
        images[name] = image
        (overlay / f"{name}.yaml").write_text(
            yaml.safe_dump(
                {
                    "apiVersion": "apps/v1",
                    "kind": "Deployment",
                    "metadata": {"name": f"portal-{name}"},
                    "spec": {
                        "template": {
                            "spec": {"containers": [{"name": name, "image": image}]}
                        }
                    },
                }
            )
        )
    manifest = target / script["MANIFEST"]
    manifest.write_text(
        "namespace: portal\nresources: [frontend.yaml, backend.yaml]\nimages:\n"
        + "".join(
            f'  - name: {image}\n    newTag: "{first}"\n' for image in images.values()
        )
    )
    baseline = commit(target)
    os.chdir(source)
    assert not update(target, prefix, first, ["backend"])
    rendering = source / "portal/backend/app/rendering"
    rendering.mkdir()
    for module in rendering.parent.glob("*.py"):
        module.rename(rendering / module.name)
    app.write_text("two")
    second = commit(source)

    def tags():
        return [i["newTag"] for i in yaml.safe_load(manifest.read_text())["images"]]

    assert update(target, prefix, second, ["frontend"])
    assert tags() == [second, first]
    assert not update(target, prefix, second, ["frontend"])
    renderer = target / "projects/service_renderer.py"
    renderer.write_text("version = 2")
    try:
        update(target, prefix, second, ["backend"])
    except ValueError as exc:
        assert "renderer mismatch" in str(exc) and tags() == [second, first]
    else:
        raise AssertionError("Accepted incompatible renderer")
    renderer.write_text("version = 1")
    assert update(target, prefix, second, ["frontend", "backend"])
    assert tags() == [second, second]
    try:
        update(target, prefix, first, ["frontend"])
    except subprocess.CalledProcessError:
        assert tags() == [second, second]
    else:
        raise AssertionError("Accepted stale release")
    assert git("rev-parse", "HEAD", cwd=target) == baseline
    assert git("diff", "--name-only", cwd=target) == str(script["MANIFEST"])
    print(
        "Local image selection, no-op, stale release rejection and unchanged Git history passed."
    )


with tempfile.TemporaryDirectory() as folder:
    try:
        check(Path(folder))
    finally:
        os.chdir(original)
