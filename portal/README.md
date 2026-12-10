# AI Platform Portal

A read-only preview of the AI Platform console. Overview shows platform resources and service status. Projects lets you inspect namespace quotas and workloads. Workspaces shows development environment status. FastAPI serves demo data by default. You can enable live Kubernetes reads for Projects and optional Prometheus metrics on project detail pages.

## Preview with Docker Compose

From `portal/`, use Docker Compose v2.17 or later:

```bash
docker compose up -d --build --wait
docker compose ps
```

Open `http://<server-ip>:18080` from a PC that can reach the Docker host. On the host itself, use http://127.0.0.1:18080. Nginx handles direct links such as `/projects/project-a` and forwards `/api/v1/` to the demo API.

Docker publishes the frontend on the host interfaces. Allow TCP port 18080 on the network path if required. The preview has no sign-in, so limit access to the intended test network or client addresses.

If the server already uses port 18080, start with `PORTAL_PORT=18081 docker compose up -d --build --wait` and use the new port in the browser. Stop the preview with `docker compose stop`.

The Compose preview starts with built-in defaults. To use settings from `backend/.env`, run `docker compose --env-file backend/.env up -d --wait`.

## Publish development images

After the workflow is available on the default branch, open **Actions → Publish portal images → Run workflow** and select the branch to build. The workflow publishes these `linux/amd64` images to GHCR using the full commit SHA as the tag:

- `ghcr.io/wesleyquest-ai/ai-platform/portal-frontend:<commit-sha>`
- `ghcr.io/wesleyquest-ai/ai-platform/portal-backend:<commit-sha>`

Check that both publish jobs succeeded before referencing the tag in GitOps. The workflow uses GitHub's built-in `GITHUB_TOKEN`. To deploy private images, configure a registry pull secret in the target namespace.

## Run in development mode

In separate terminals, from the repository root:

```bash
cd portal/backend
uv sync --locked
uv run uvicorn app.main:app --reload
```

```bash
cd portal/frontend
npm ci
npm run dev
```

Open http://127.0.0.1:5173. Vite forwards `/api` to http://127.0.0.1:8000. Use `PORTAL_API_TARGET` in `frontend/.env` to override that target. Swagger is available at http://127.0.0.1:8000/docs. The API health check is at `/api/v1/health`.

## Verify

From `frontend/`:

```bash
npm run typecheck
npm run lint
npm run build
```

From `backend/`:

```bash
uv run ruff check
uv run ruff format --check
uv run pytest
```

## Structure

| Path | Contents |
| --- | --- |
| `frontend/src/app/` | Router and TanStack Query provider |
| `frontend/src/config/navigation.ts` | Sidebar groups and routes |
| `frontend/src/components/` | shadcn/ui, dashboard layout, shared components |
| `frontend/src/features/` | Overview, Projects, Workspaces and their API calls |
| `backend/app/` | FastAPI routes, Pydantic schemas and demo data |
| `backend/tests/` | API contract and behavior checks |

The two Docker images can be deployed independently. For a future Kubernetes deployment, configure the Nginx upstream to point to the FastAPI Service and manage the deployment from the separate GitOps repository.

Authentication, project permissions, persistence, additional Kubernetes views, platform-wide Prometheus metrics, Coder, and application deployment are future work. The organization selector, search, notifications, and user menu are labeled previews. See [frontend notes](frontend/README.md) and [backend settings](backend/README.md).
