# FastAPI service

Edit `app/main.py` to change the API. The starter uses Python 3.12, FastAPI and Uvicorn. It includes a Dockerfile, HTTP tests and workflows for GitHub Actions and GitLab CI.

## Run in a workspace

In the IDE terminal, run the following commands. New platform Python workspaces include a cache for the starter dependencies. Add `--offline` after `uv run` to require a local install. New dependencies need an approved package source.

```bash
cd ~/fastapi
uv run --locked uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --root-path /proxy/8000
```

Keep the terminal open. In the workspace details, choose **Preview** and enter port 8000. Leave the path empty for the JSON response or enter `/docs` for Swagger UI. Preview shares the IDE browser origin. Only run trusted code.

For local development outside the portal, run the command from the repository root without `--root-path /proxy/8000` and open http://127.0.0.1:8000/docs.

## Test changes

In a second terminal, open the repository directory and run `uv run --locked python tests/test_api.py`. Use `uv add` for new dependencies and commit both pyproject.toml and uv.lock.

On a machine with Docker you can also test the image. The workspace does not need Docker.

```bash
docker build --platform linux/amd64 -t my-api:check .
bash tests/check.sh my-api:check
```

The container checks run as UID 10001 with a read-only root filesystem and no external network. Keep GET /health and GET / working or update the tests. Keep secrets out of the repository and image.

The Dockerfile precompiles dependency bytecode during the build to reduce startup work on small CPU limits. After changing dependencies, rebuild and check the image. Allow time for the new pods to pass readiness checks before promoting.

## Build on a disconnected network

On a connected Linux amd64 builder, run `bash prepare-wheels.sh` in a clean checkout. This downloads only wheels that match the locked hashes, including uv. For an internal Python index, set `PIP_CONFIG_FILE` to an absolute path outside the repository and optionally set `PIP_CERT` to its CA bundle. The download container is disposable. Use a single approved index. Keep credentials out of build arguments and Git.

Transfer the **wheels/** directory as a build artifact together with the matching source revision. Preload the pinned Python base on the disconnected builder, or set `PYTHON_IMAGE` to a trusted internal copy pinned by digest for both preparation and build. The build worker must be able to resolve the base even when build commands have no network.

```bash
docker build --network none --build-arg OFFLINE=1 -t my-api:check .
bash tests/check.sh my-api:check
```

For an internal base, add `--build-arg PYTHON_IMAGE="$PYTHON_IMAGE"`. Prepare a fresh bundle whenever the lockfile, Python base or uv pin changes. CI must restore wheels before the build. The default GitHub workflow uses the online build.

## Publish and deploy

1. Run `git remote -v`. If origin is missing, create an empty GitHub or GitLab repository and run `git remote add origin <HTTPS-URL>` with its clone URL. Use your own Git credentials. Keep tokens out of URLs. GitHub requires access to the shared workflow and GHCR. For GitLab, review the setup below before pushing.
2. Review and push the initial commit.

   ```bash
   git add .
   git diff --cached --stat
   git commit -m "Initialize FastAPI service"
   git push -u origin main
   ```

3. On GitLab, open **Build → Pipelines** and check the **verify-and-publish** job for the tested digest. On GitHub, open **Actions → Service CI**. Pull requests run tests. A successful main build publishes the commit tag to GHCR. The latest main commit also updates the dev tag. Check the repository and digest in the run summary.
4. Open **Projects → Deployments → Register service** as a project owner or administrator. Choose **Container Image**, select the published tag and check the digest, port 8000 and Internal access before deploying. For private images the project needs registry read access.
5. Once development is healthy, optionally enable **Settings → Automatic development deployment** for the dev tag. Enabling it records a baseline. Later digest changes trigger deployment. Use **Deploy** to select a specific image immediately.
6. Review the tested image in **Promote**. Set production variables and secrets separately and use `/health` for HTTP readiness.

## GitLab setup

Use a project with the GitLab Container Registry enabled and a trusted Runner. Ask the group owner to set `SERVICE_KANIKO_IMAGE` to an approved, maintained Kaniko debug image with a shell, pinned by digest. It must be available to the build job. Set `SERVICE_PYTHON_IMAGE` only to override the pinned Python base, for example with an internal mirror. The Runner needs access to the registry and the base image. GitLab supplies short-lived job credentials.

For a private GitLab host, confirm that workspace DNS and outbound HTTPS allow the server and its port. If your site uses a private CA, use the public CA bundle provided by your administrator. For example, run `git config --local http.https://git.example.org:8443/.sslCAInfo "$HOME/company-ca.crt"` with your server and CA path. Do not disable TLS verification.

Merge requests build without publishing. A push to the default branch publishes a candidate tagged with the commit SHA. CI runs the HTTP tests against that exact digest. Only a successful test on the current branch tip can move `dev`. A failed build can leave an unverified commit tag. Deploy from a successful job and confirm the digest. For disconnected builds, restore the wheel bundle before the executor starts and set `OFFLINE=1`.

## Update an existing workflow

For an existing GitHub app, enable `development_tag: true` in the publish job and serialize publication with `concurrency`. Only trusted CI should update the dev tag. For another CI provider, publish the tested image under a commit tag and update dev only if the commit is still the tip of the default branch.

The workflow in `.github/workflows/image.yaml` pins both calls to the same revision. Review changes before updating both references. See [Reusing workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows).
