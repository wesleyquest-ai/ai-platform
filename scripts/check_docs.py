"""Check repository filenames and Markdown using only Python and Git, including local edits."""

import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
SPECIAL = {"README.md", "AGENTS.md", "NAMING.md", "SHADCN-LICENSE.md"}
NAME = re.compile(r"[a-zA-Z0-9가-힣]+(?:-[a-zA-Z0-9가-힣]+)*\.md")
LINK = re.compile(r"\[[^\]\n]*\]\(\s*(<[^>]+>|[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)")
SCRIPT = re.compile(
    r"(?<![\w./-])(?:\./)?((?:scripts|clusters|tests|foundation|platform|projects|portal)/"
    r"[\w./-]+\.(?:sh|py))\b"
)
RETIRED = re.compile(r"(?<![\w.-])/(?:api/v1/(?:admin/)?)?directory(?:\b|/)")


def slug(title):
    return re.sub(r"[^\w -]", "", title.lower()).replace(" ", "-")


def check(root, files):
    issues = []
    anchors = defaultdict(set)
    links = []
    # References to commands run from a separate checkout are checked there.
    if Path("docs/README.md") in files:
        external = {"tests/pvc/verify.py", "tests/validate.sh"}
        bases = (Path("."), Path("portal/backend"), Path("templates/fastapi"))
    else:
        external = {"tests/check.py"}  # airflow-dags repository
        bases = (Path("."),)
    docs = sorted(path for path in files if path.suffix == ".md")

    def error(path, n, message):
        issues.append(f"{path}:{n}: {message}")

    for path in sorted(files):
        if path.suffix == ".py" and path.name not in {"__init__.py", "__main__.py"}:
            if not re.fullmatch(r"[a-z][a-z0-9]*(?:_[a-z0-9]+)*", path.stem):
                error(path, 1, "Use snake_case for all Python files")
        if path.suffix == ".yml" and path.name != ".gitlab-ci.yml":
            error(path, 1, "Use .yaml for YAML files")
        if path.suffix in {".sh", ".yaml", ".ts", ".tsx"} and path.name != "Chart.yaml":
            if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+)*", path.stem):
                error(path, 1, "Use lowercase kebab-case for filenames")
    directories = {d for path in files for d in path.parents if d != Path(".")}
    for directory in sorted(directories):
        if directory.name in {".github", ".devcontainer"}:
            continue
        python_package = directory / "__init__.py" in files
        role = directory.parent == Path("foundation/ansible/roles")
        separator = "_" if python_package or role else "-"
        if not re.fullmatch(rf"[a-z0-9]+(?:{separator}[a-z0-9]+)*", directory.name):
            error(directory, 1, f"Use lowercase words separated by '{separator}'")

    for path in docs:
        if (
            path.name not in SPECIAL
            and (
                not NAME.fullmatch(path.name)
                or path.stem.isupper()
                and path.stem != "CI-CD"
            )
        ):
            error(path, 1, "Use hyphen-separated words in the filename")
        if path.name.endswith("-LICENSE.md"):
            continue
        fence = None
        titles = 0
        for n, line in enumerate(
            (root / path).read_text(encoding="utf-8").splitlines(), 1
        ):
            for ref in SCRIPT.findall(line):
                if ref in external or (
                    Path("docs/README.md") in files
                    and ref.startswith(("clusters/", "projects/"))
                ):
                    continue
                if not any(base / ref in files for base in bases):
                    error(path, n, f"Missing script: {ref}")
            if (
                "`./platform-installer" in line
                or line.lstrip().startswith("./platform-installer ")
            ) and (
                Path("platform-installer") not in files
                and not (root / "clusters").exists()
            ):
                error(path, n, "Missing platform-installer")
            if RETIRED.search(line):
                error(path, n, "Retired portal path")
            if fence:
                if re.fullmatch(
                    r"\s*" + fence[0] + "{" + str(len(fence)) + r",}\s*", line
                ):
                    fence = None
                continue
            if match := re.match(r"^\s*(`{3,}|~{3,})", line):
                fence = match[1]
                continue
            if match := re.match(r"^(#{1,6})\s+(.+)", line):
                titles += len(match[1]) == 1
                base = slug(match[2].strip())
                anchor, index = base, 0
                while anchor in anchors[path]:
                    index += 1
                    anchor = f"{base}-{index}"
                anchors[path].add(anchor)
            if line.endswith((" ", "\t")):
                error(path, n, "Trailing whitespace")
            prose = re.sub(r"`[^`]*`", "", line)
            for target in LINK.findall(prose):
                links.append((path, n, target.strip("<>")))
            if "포탈" in prose or "AI플랫폼" in prose:
                error(path, n, "Use 포털 and AI Platform")
        if fence:
            error(path, n, "Unclosed code block")
        if titles != 1:
            error(path, 1, f"Expected one level-one heading, found {titles}")

    for path, n, target in links:
        try:
            url = urlsplit(target)
        except ValueError:
            error(path, n, f"Invalid link: {target}")
            continue
        if url.scheme or url.netloc:
            continue
        local = unquote(url.path)
        dest = root / path if not local else root / path.parent / local
        try:
            rel = dest.resolve().relative_to(root)
        except ValueError:
            error(path, n, f"Link outside checkout: {target}")
            continue
        if rel not in files and not any(rel in p.parents for p in files):
            error(path, n, f"Missing target: {target}")
        elif (
            url.fragment
            and rel.suffix == ".md"
            and unquote(url.fragment) not in anchors[rel]
        ):
            error(path, n, f"Missing heading: {target}")
    return issues


def main():
    data = subprocess.check_output(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=ROOT,
    )
    files = {Path(p) for p in data.decode().split("\0") if p and (ROOT / p).is_file()}
    issues = check(ROOT, files)
    if Path("docs/README.md") in files:
        for path in files:
            if path.suffix == ".md" and path.parts[0] == "docs":
                index = path.parent / "README.md"
                if index not in files and path.parent != Path("docs/architecture"):
                    issues.append(f"{path}: missing {index}")
    if issues:
        print("\n".join(issues), file=sys.stderr)
        return 1
    print("Naming and Markdown checks passed:", sum(p.suffix == ".md" for p in files), "documents")
    return 0


if __name__ == "__main__":
    sys.exit(main())
