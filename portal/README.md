# AI Platform Portal

The AI Platform console starts in read-only mode. With the GitOps writer configured, platform administrators can manage development projects directly using Projects → New project and the row actions menu. Overview shows recent work and projects. Administrators see cluster and platform health via `GET /api/v1/infrastructure/health`. Project Overview compares development and production. Resources → Usage shows current usage, history and an expandable quota table. Storage shows PVC and storage requests. Infrastructure → Namespaces filters namespace usage by resource group. Infrastructure shows cluster and shared platform service usage, with node and namespace details for administrators. FastAPI serves demo data by default. Live capacity requires Kubernetes node list permission. Usage charts require Prometheus.

## Overview metrics

Overview, search and notification links share `GET /api/v1/deployments?summary=true`.
The response excludes images, revisions and history. The project view still receives the images needed
for production comparisons. Platform service health and infrastructure details use the same per-namespace
status calculation. Deploy the backend before the frontend to expose `service_status`.


With live project and infrastructure metrics enabled, `GET /api/v1/overview/usage` reports
container usage against allocatable resources across all nodes. My resource usage covers
active projects assigned to the signed-in user in PostgreSQL, including for administrators.
The same response includes a separate `projects` map of usage and limits for each readable project.
Platform administrators can compare all configured projects in the directory.
See the [portal design](../docs/architecture/포털.md) for routes and future environment registration.
It includes all workloads in those projects. Each project's quota still applies independently.

Check `kube_resourcequota{resourcequota="project-capacity",type="hard"}` in Prometheus
for `limits.cpu` and `limits.memory` per namespace. A missing limit or reading in any
assigned project suppresses that metric's percentage. A zero used Pod count in the same
quota permits missing usage to count as zero. Measured five-minute CPU averages are preserved.

## Preview with Docker Compose

From `portal/`, use Docker Compose v2.17 or later:

```bash
docker compose up -d --build --wait
docker compose ps
```

Open `http://<server-ip>:18080` from a PC that can reach the Docker host. On the host itself, use http://127.0.0.1:18080. Nginx handles direct links such as `/projects/project-a` and forwards `/api/v1/` to the demo API.

Docker publishes the frontend on the host interfaces. Allow TCP port 18080 on the network path if required. The preview starts with sign-in disabled, so limit access to the intended test network or client addresses.

If the server already uses port 18080, start with `PORTAL_PORT=18081 docker compose up -d --build --wait` and use the new port in the browser. Stop the preview with `docker compose stop`.

The Compose preview starts with built-in defaults. To use settings from `backend/.env`, run `docker compose --env-file backend/.env up -d --wait`.

## Identify the frontend build

GitHub and GitLab builds show the first seven characters of the frontend commit at the bottom of the expanded sidebar. Hover or focus the SHA to see the full commit. The backend may be deployed separately. Local builds omit the label unless you supply a full 40-character Git SHA via `VITE_COMMIT_SHA` (Docker build argument or Vite environment variable).

## Publish Portal images

Changes under `portal/frontend/` or `portal/backend/` on `main` run **Publish portal images** automatically. The workflow checks the changed components and publishes only their images. To rebuild a specific version manually, open **Actions → Publish portal images → Run workflow**, select the branch, and choose `all`, `frontend`, or `backend`. The default image prefix follows the GitHub repository. Set `PORTAL_IMAGES` to override it and align the GitOps `portalImages` value. The workflow publishes these `linux/amd64` images to GHCR using the full commit SHA as the tag:

- `ghcr.io/<owner>/<repository>/portal-frontend:<commit-sha>`
- `ghcr.io/<owner>/<repository>/portal-backend:<commit-sha>`

CI ends after image publication. Follow the [Portal release guide](../docs/매뉴얼/포털-배포.md) to prepare the GitOps change in `apps/portal/overlays/main/kustomization.yaml`. Argo CD syncs the shared Portal after the reviewed change merges. Configure a registry pull secret in the portal namespace for private images.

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

## Verify sign-in with local Keycloak

From `portal/` on the development machine, run Keycloak on loopback and import the [development realm](dev/keycloak/ai-platform-realm.json). This example uses a disposable instance. Enter a password for its local admin console when prompted.

```bash
(
  read -rsp 'Local Keycloak admin password: ' KC_BOOTSTRAP_ADMIN_PASSWORD
  printf '\n'
  test -n "$KC_BOOTSTRAP_ADMIN_PASSWORD" || exit 1
  export KC_BOOTSTRAP_ADMIN_PASSWORD
  docker run --rm --name portal-keycloak \
    -p 127.0.0.1:18090:8080 \
    -e KC_BOOTSTRAP_ADMIN_USERNAME=admin -e KC_BOOTSTRAP_ADMIN_PASSWORD \
    --mount "type=bind,source=$PWD/dev/keycloak,target=/opt/keycloak/data/import,readonly" \
    quay.io/keycloak/keycloak:26.8.2 start-dev --import-realm
)
```

1. Open http://127.0.0.1:18090/admin/ and select the `ai-platform` realm. Under **Clients → portal → Credentials**, copy the client secret.
2. Create accounts and set passwords under **Credentials**. Assign only platform administrators to `/platform-admin`.
3. Set these variables in `portal/backend/.env` or export them in the backend terminal. Use the client secret from step 1 and keep the file private.

```dotenv
PORTAL_ORIGIN=http://127.0.0.1:5173
PORTAL_OIDC_ISSUER=http://127.0.0.1:18090/realms/ai-platform
PORTAL_OIDC_CLIENT_ID=portal
PORTAL_OIDC_CLIENT_SECRET=<client-secret-from-keycloak>
```

4. Run FastAPI and Vite as shown above. Open http://127.0.0.1:5173, follow the automatic Keycloak redirect, and test the project accounts and administrator in separate browser sessions. Demo accounts have no project grants by default. For live membership management configure PostgreSQL, OIDC, Kubernetes and the live project catalog as described in the [backend guide](backend/README.md). Users sign in once, then an administrator assigns their roles in Projects → Members. When infrastructure metrics are enabled, its Infrastructure page shows cluster totals and total platform usage. The administrator also sees node and namespace details. Sign out from the account menu.

If using Compose with an OIDC provider, the issuer URL must be reachable from both the browser and the backend container. Register the exact portal URL plus `/api/v1/auth/callback` as the valid redirect URI and the portal URL plus `/` as the valid post-logout redirect URI. Use HTTPS outside loopback. OIDC settings and session behavior are described in the [backend README](backend/README.md).

## Verify

From `frontend/`:

```bash
npm run typecheck
npm run lint
npm run test:unit
npm run check:unused
npm run check:duplicates
npm run build
npx playwright install --only-shell chromium
npm run test:e2e
```

The build checks for circular imports in application code. The duplicate check scans `src` for matching blocks of at least 16 lines and 120 tokens.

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
| `frontend/src/features/` | Sign-in, Overview, Projects, Workspaces, Infrastructure and their API calls |
| `backend/app/` | FastAPI routes, Pydantic schemas and demo data |
| `backend/tests/` | API contract and behavior checks |

The two Docker images can be deployed independently. For a future Kubernetes deployment, configure the Nginx upstream to point to the FastAPI Service and manage the deployment from the separate GitOps repository.

Portal manages personal workspaces in explicitly enabled development namespaces.

Platform admins use `/projects/new` to review a development project before committing it. Open `/projects/{id}/settings` for General, Resources and Danger zone. The resource editor checks the GitOps LimitRange and current Kubernetes quota usage. Changes require the matching backend version.

## Project capacity

Sync the GitOps `apps/portal/overlays/main/pool.json` ConfigMap entry before deploying the new backend.
Infrastructure → Overview → Project quotas shows a read-only budget. Manage the platform reserve in GitOps using the same pool.json file.
The reserve starts at zero. The creation form caps requests at allocatable on Ready, uncordoned nodes minus the
reserve and existing project request quotas. Node reservations are already reflected in Allocatable. Infrastructure → Nodes shows remaining capacity per node based on scheduled
workload requests. Infrastructure → Namespaces → Project quotas lists development and production quotas.

See the [GitLab migration guide](../docs/development/GitLab-전환.md) for GitLab CI, Runner images, GitOps credentials and optional automatic promotion on either provider.
