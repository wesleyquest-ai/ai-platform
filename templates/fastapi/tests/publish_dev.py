"""Move dev to the tested GitLab image if this is still the default branch tip."""

import base64
import hashlib
import json
import os
import ssl
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def publish(env):
    origin = env["CI_SERVER_URL"]
    registry = env["CI_REGISTRY"]
    image = env["CI_REGISTRY_IMAGE"]
    sha = env["CI_COMMIT_SHA"]
    branch = env["CI_DEFAULT_BRANCH"]
    if env.get("CI_COMMIT_BRANCH") != branch or not origin.startswith("https://"):
        raise SystemExit("Expected the default branch on GitLab HTTPS")
    if not image.startswith(registry + "/"):
        raise SystemExit("Use the project's GitLab Container Registry")
    context = ssl.create_default_context()
    if env.get("CI_SERVER_TLS_CA_FILE"):
        context.load_verify_locations(env["CI_SERVER_TLS_CA_FILE"])
    client = build_opener(NoRedirect(), HTTPSHandler(context=context))

    def fetch(url, headers, data=None):
        request = Request(url, data=data, headers=headers, method="PUT" if data else "GET")
        with client.open(request, timeout=30) as response:
            return response.read(), response.headers

    # Use the same read permission as the Runner checkout, including on private GitLab.
    refs = f"{origin}/{env['CI_PROJECT_PATH']}.git/info/refs?service=git-upload-pack"
    job = base64.b64encode(("gitlab-ci-token:" + env["CI_JOB_TOKEN"]).encode()).decode()
    result, headers = fetch(refs, {"Authorization": "Basic " + job})
    if headers.get_content_type() != "application/x-git-upload-pack-advertisement":
        raise SystemExit("Expected a Git reference advertisement")
    suffix = f" refs/heads/{branch}".encode()
    heads = [line[4:44] for line in result.splitlines() if line[44:].split(b"\0")[0] == suffix]
    if len(heads) != 1:
        raise SystemExit("Cannot identify the default branch tip")
    if heads[0] != sha.encode():
        print("A newer commit is available. Keeping dev unchanged.")
        return
    repo = image[len(registry) + 1:]
    query = urlencode({"service": "container_registry", "scope": f"repository:{repo}:pull,push"})
    credentials = env["CI_REGISTRY_USER"] + ":" + env["CI_REGISTRY_PASSWORD"]
    basic = base64.b64encode(credentials.encode()).decode()
    result, _ = fetch(f"{origin}/jwt/auth?{query}", {"Authorization": "Basic " + basic})
    auth = {"Authorization": "Bearer " + json.loads(result)["token"]}
    url = f"https://{registry}/v2/{repo}/manifests/"
    types = "application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json"
    manifest, headers = fetch(url + sha, {**auth, "Accept": types})
    digest = "sha256:" + hashlib.sha256(manifest).hexdigest()
    if digest != headers["Docker-Content-Digest"] or digest != env["SERVICE_DIGEST"]:
        raise SystemExit("Unexpected manifest digest")
    _, published = fetch(url + "dev", {**auth, "Content-Type": headers["Content-Type"]}, manifest)
    if published["Docker-Content-Digest"] != digest:
        raise SystemExit("Unexpected dev digest")
    print(f"Published {image}@{digest} as dev")


if __name__ == "__main__":
    publish(os.environ)
