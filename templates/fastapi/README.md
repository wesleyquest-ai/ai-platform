# FastAPI service

Edit `app/main.py` to change the API. The starter uses Python 3.12, FastAPI and Uvicorn. It includes a Dockerfile, HTTP tests and a GitHub Actions workflow.

## Run in a workspace

In the IDE terminal, run the following commands. The first run needs access to the package index.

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

## Publish and deploy

1. Run `git remote -v`. If origin is missing, create an empty GitHub repository and run `git remote add origin https://github.com/OWNER/REPOSITORY.git` with your repository URL. Use your own Git credentials. Your repository must allow the shared workflow and GHCR publishing.
2. Review and push the initial commit.

   ```bash
   git add .
   git diff --cached --stat
   git commit -m "Initialize FastAPI service"
   git push -u origin main
   ```

3. Open **Actions → Service CI**. Pull requests run tests. A successful main build publishes the commit tag to GHCR. The latest main commit also updates the dev tag. Check the repository and digest in the run summary.
4. Open **Projects → Deployments → Register service** as a project owner or administrator. Choose **Container Image**, select the published tag and check the digest, port 8000 and Internal access before deploying. For private images the project needs registry read access.
5. Once development is healthy, optionally enable **Settings → Automatic development deployment** for the dev tag. Enabling it records a baseline. Later digest changes trigger deployment. Use **Deploy** to select a specific image immediately.
6. Review the tested image in **Promote**. Set production variables and secrets separately and use `/health` for HTTP readiness.

## Update an existing workflow

For an existing GitHub app, enable `development_tag: true` in the publish job and serialize publication with `concurrency`. Only trusted CI should update the dev tag. For another CI provider, publish the tested image under a commit tag and update dev only if the commit is still the tip of the default branch.

The workflow in `.github/workflows/image.yaml` pins both calls to the same revision. Review changes before updating both references. See [Reusing workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows).
