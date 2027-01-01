# Portal backend

Run with Python 3.12 and uv. See the [portal README](../README.md) for development, checks, and container commands.

The API serves read-only demo data from `app/demo.py` by default. Pydantic response models are in `app/schemas.py`. All application routes are versioned under `/api/v1`. Swagger UI is available on the backend at `/docs` and the schema is at `/openapi.json`.

Optional settings in `.env` can change the display name of the container registry and enable service links. Links default to absent. From `portal/`, pass this file to the Compose preview with `docker compose --env-file backend/.env up -d --wait`.

```dotenv
PORTAL_REGISTRY_NAME="GitLab Registry"
PORTAL_SERVICE_URLS='{"argocd":"https://argocd.example.test"}'
```

Demo service keys are `prefect`, `openmetadata`, `mlflow`, `argocd`, `registry`, `postgresql`, and `minio`. These URLs are shown to browser users, so configuration must contain public-facing service addresses without credentials.


## Applications and integrations

Deploy the backend before the frontend. The live catalog uses `GET /api/v1/applications` for authenticated users and `GET /api/v1/integrations` for administrators. An owner can inspect their own binding with `?project=<project-id>`. Only the administrator receives external launch URLs. Keep target SSO and authorization enabled. The portal never forwards its service credentials to the browser.

Use `PORTAL_SERVICE_URLS` in the environment overlay to supply approved HTTPS links for `airflow-dev`, `airflow-prod`, `grafana`, `argocd`, `mlflow`, `openmetadata` or `langfuse`. Omit user information, query strings and fragments. Grafana and Argo CD fall back to the configured namespace dashboard and Argo CD URL. Airflow can use the validated project connection for the same environment. The legacy `airflow` link applies only to DEV. Adding a link neither provisions a service nor grants user access.

Run **Check connection** on a project binding to read the first allowed DAG in the selected environment via `GET /projects/{project}/integrations/airflow/check?env=dev` or `?env=prod`. Configured means that configuration was detected. It does not guarantee service availability. Apply connection and secret changes through the existing GitOps workflow.

## Pipeline controls

Deploy the GitOps publisher and its empty initial `dev/retired.json` before enabling DEV removals. Preserve existing retirement entries on upgrades. Startup migration 022 extends the pipeline release ledger and Activity view. Deploy the backend before the frontend.

Review with GET and submit with same-origin POST at `/api/v1/projects/{project}/pipeline-controls/{env}/{dag}/{action}`. The actions are `pause`, `resume` and `delete`. Send the reviewed `head`, `target`, `uid` and the exact DAG ID as `confirmation`. Deletion removes only the selected deployment. Keep automatic mutation retries disabled. Check Activity for uncertain results.

## Directory pagination

Live clients can request `GET /api/v1/projects?page=1&size=10` (maximum size 50) and `GET /api/v1/deployments?page=1` (eight services per page). Omit `page` to preserve the original response. Demo clients use the original shape. Authorization and cluster observations precede pagination, so paging reduces response size while cluster reads still cover the authorized catalog.

Deployment `items` includes both available environments for each matching service. Render only application IDs in `visible`. Counts refer to matching deployments before the status filter, and `total` counts filtered services. The optional `release` parameter returns the authorized selection separately in `selected` even outside the page.

## Read projects from Kubernetes

When configured, `PORTAL_PROJECTS_FILE` overrides the static list. Mount the generated JSON
directory read-only at `/etc/portal/projects`. Each request opens `projects.json` again.
The API returns 503 on an invalid catalog. The development namespace is the immutable ID.
The optional admin-only `GET /api/v1/admin/projects` reads editable definitions.
`POST /api/v1/admin/projects` checks OIDC, admin membership, Origin and the previous
definition. Set `PORTAL_GITOPS_REPOSITORY` and inject `PORTAL_GITOPS_WRITE_TOKEN`
from the backend-only `portal-project-writer` Secret. GitHub uses Contents write and GraphQL with expectedHeadOid. For GitLab, set PORTAL_GITOPS_PROVIDER=gitlab and PORTAL_GITOPS_BASE_URL to the HTTPS origin including any custom port. Use a separate project access token with write_repository and grant direct push to main. PORTAL_GITOPS_REPOSITORY accepts nested GitLab groups. The GitLab writer requires Git in PATH, a writable temporary directory and a trusted CA. Each change uses a temporary bare repository, reads blobs without checkout and pushes a single fast-forward commit. The response identifies the Git commit. Check Argo CD separately for reconciliation.

Only platform administrators can enqueue deletion. GET `/api/v1/admin/projects/{id}/delete-check` returns workload counts, claims and the Namespace UID. POST `/api/v1/admin/deletions/{id}` requires the original definition as `previous`, exact ID as `confirmation`, `uid` and `stop_workloads: true`. GET `/api/v1/admin/deletions` reports status and recent audit events. POST `/api/v1/admin/deletions/{id}/retry` resumes failed work. Both writes require the portal Origin.

PostgreSQL row locks serialize each step across replicas. The worker waits for GitOps to enforce zero quotas, drains workloads using UID preconditions, releases prune guards and removes the target declarations. It verifies Namespace, Application and AppProject removal before clearing grants. Unmanaged claims block deletion. The backend needs the GitOps v3 observer roles. Follow the project upgrade guide in the GitOps repository before enabling auto-prune.

With the v4 GitOps catalog, API paths and membership keys use project IDs and Kubernetes lookups use `<id>-dev`. Without a catalog, the namespace list defaults to empty. The following standalone diagnostic uses explicit namespace names as keys. Grant the backend identity only the `list` verb on pods, resourcequotas, persistentvolumeclaims, events, deployments, statefulsets, daemonsets, jobs and cronjobs in the selected namespaces. Keep the kubeconfig outside the repository.

From `portal/backend/`:

```bash
export PORTAL_KUBERNETES_MODE=kubeconfig
export PORTAL_KUBERNETES_NAMESPACES='["project-a-dev","project-b-dev"]'
export PORTAL_KUBECONFIG=/absolute/path/to/project-reader.kubeconfig

kubectl --kubeconfig "$PORTAL_KUBECONFIG" -n project-a-dev get pods,resourcequota
kubectl --kubeconfig "$PORTAL_KUBECONFIG" -n project-b-dev get pods,resourcequota
uv run uvicorn app.main:app --reload
```

In another terminal, start Vite using the [portal README](../README.md). Visit
`http://127.0.0.1:5173/projects/project-a-dev` or `http://127.0.0.1:5173/projects/project-b-dev` on the development machine. The list displays the configured namespaces, Pod counts, and status. It shows `No workloads` when Kubernetes returns zero Pods, and `Unavailable` if a namespace's Pod list could not be read. A successful detail lookup uses the same Pod status logic.

The detail pages show Pods and CPU and memory ResourceQuota entries. Each quota is shown separately because
quotas can overlap. The quota table shows Kubernetes quota consumption. Configure Prometheus to show measured
CPU and memory in the Actual usage card.

For future in-cluster use, set `PORTAL_KUBERNETES_MODE=in-cluster` and bind the
backend Pod's service account to the same namespaced permissions. Overview and Workspaces
continue serving demo data. Limit unauthenticated live previews to authorized operators.


## Read project usage from Prometheus

On the dev host, forward the existing monitoring Service in a separate terminal:

```bash
sudo k3s kubectl -n monitoring port-forward \
  svc/monitoring-kube-prometheus-prometheus 9090:9090
```

Add `PORTAL_PROMETHEUS_URL=http://127.0.0.1:9090` to `backend/.env`, or export it before
starting FastAPI. For a backend running in K3s, use
`http://monitoring-kube-prometheus-prometheus.monitoring.svc:9090` when the Service
is reachable from the backend Pod.

`GET /api/v1/projects/{project_id}/usage` uses the same namespace allowlist as the
Projects view. It queries kubelet cAdvisor metrics. CPU is evaluated over five
minutes and memory is the current working set. Both queries use the same evaluation
time. To compare in Grafana Explore, use the same Prometheus data source and evaluate
the expressions in [the Prometheus integration](app/integrations/prometheus.py)
as instant queries at the card's evaluation time.

An empty namespace shows `No workloads`. Missing samples and upstream query errors
show `Unavailable` with separate explanations. Missing or failed metrics leave Pod
status and ResourceQuota available.

## Read cluster infrastructure metrics

Infrastructure reports node readiness, total capacity, and allocatable CPU and memory
from the Kubernetes Node API in live mode and kube-state-metrics in the Prometheus-only demo. Workload usage comes from kubelet cAdvisor and is grouped by
namespace. The snapshot uses a single evaluation time for all queries. CPU is averaged
over five minutes, and memory is the latest working set.

Set `PORTAL_INFRASTRUCTURE_ENABLED=true` and `PORTAL_PROMETHEUS_URL` on an OIDC-enabled
deployment or an operator-only preview. `PORTAL_INFRASTRUCTURE_PLATFORM_NAMESPACES` provides fallback namespaces for the Platform
group, and the project catalog or `PORTAL_KUBERNETES_NAMESPACES` sets the Projects group. The API groups
`kube-system` as System and other measured namespaces as Other.

To verify, compare `GET /api/v1/infrastructure` with `kubectl get nodes -o json` and with
the namespace-level cAdvisor CPU and memory queries in Prometheus at the response's
`evaluated_at` timestamp. Compare `status.capacity` and `status.allocatable` separately.
The administrator view adds four tabs. Summary responses omit namespace names, pods and history.
Namespace discovery uses `kube_namespace_labels` in addition to the configured set.
Projects and kube-system always take precedence.

- **Overview** shows node readiness, namespace inventory from `kube_namespace_created`,
  Pod phases and resource distribution. Capacity includes all reporting nodes, even
  when they are not ready. The ratios use allocatable as the denominator.
- **Services** uses the two exported namespace labels `platform.ai-platform.io/type=platform`
  and `platform.ai-platform.io/service`. Pod names, phases and readiness come from
  kube-state-metrics. The administrator endpoint `GET /api/v1/infrastructure/services/history`
  returns one hour of aligned five-minute samples per platform namespace. It accepts no
  caller-provided namespace selector. Missing samples are null. Set
  `PORTAL_GRAFANA_NAMESPACE_DASHBOARD` to the Grafana namespace dashboard URL without
  parameters to enable the detail link. The portal adds `var-namespace` on navigation.
- **Nodes** groups cAdvisor samples by `node`. Host CPU sums non-idle time over
  five minutes. Host memory is total minus available. Host figures include Kubernetes
  and use node capacity as the denominator. Check `node_uname_info` for a `nodename`
  matching the Kubernetes node and the same `job` and `instance` as the exporter metrics.
  Memory and disk pressure come from `kube_node_status_condition`.
- **Namespaces** ranks measured usage against the largest namespace before filtering.
  The table also retains configured namespaces without samples. These entries do not
  increase the namespace inventory count.

Requests and limits sum `kube_pod_container_resource_requests` and
`kube_pod_container_resource_limits` for scheduled regular containers in nonterminal
Pods, matched to `kube_pod_status_phase` by namespace, Pod and UID. These figures
exclude init containers and Pod overhead. They cannot guarantee scheduling capacity.
Missing series appear as **No data**. A partial scrape can understate totals.
For troubleshooting, compare the same evaluation time in Grafana Explore and check
the labels above. A failed optional query leaves the other panels available.

## Authentication and project access

Set all four OIDC variables from [the environment template](.env.example) to require sign-in. Use a confidential OIDC client with Authorization Code flow and PKCE S256. The backend validates the ID token and uses the `/platform-admin` group for platform administrators. Each authenticated request loads project roles from PostgreSQL.

| Principal | Access |
| --- | --- |
| Viewer | Assigned project details and usage |
| Developer | Viewer access and personal workspaces in NFS development projects when enabled site-wide |
| Owner | Developer access and management of developers and viewers |
| `/platform-admin` | All configured projects and detailed Infrastructure metrics |
| Any signed-in user | Cluster totals and combined shared platform service usage |

The UI and API share an origin. The browser receives an opaque HttpOnly cookie, marked Secure on HTTPS. Sessions expire after two hours without recorded input or twelve hours after the last active Keycloak authentication. The portal requests `max_age=43200` and verifies the signed ID token’s `auth_time`. An SSO redirect does not restart the twelve-hour window. Configure Keycloak to issue refresh tokens and renewed ID tokens, with SSO and client limits that cover the [session policy](../../docs/architecture/포털-사용자-권한.md#로그인-유지와-만료). Activity refreshes the verified administrator claim after four minutes. Session records contain sensitive refresh tokens. Restrict Redis access to the backend and keep persistence disabled. Sign-out revokes the portal session and uses the provider's end-session endpoint when it is advertised.

For loopback development, FastAPI can store sessions in memory. Restarting that process ends those sessions. For a multi-replica deployment, set `PORTAL_SESSION_REDIS_URL` on each replica to the same private Redis 6.2 or newer service using a backend secret. Redis stores both the short-lived login transaction and the portal session, so a callback can reach any replica. FastAPI requires this setting for a non-loopback origin and returns HTTP 503 if the session store is unavailable. Use HTTPS for the portal and issuer outside loopback. If using a private CA, configure trust in the backend and browser.

### Development resource APIs

Under `/api/v1/projects/{project_id}`, the project membership and live catalog checks also cover
`history?window=1h` (1h, 6h, 24h or 7d), `pod-metrics` and `inventory/{section}` (workloads, storage or events).
History requires Prometheus range queries. Inventory requires the updated namespace-scoped portal-reader Role from GitOps. These routes do not write to Kubernetes.

### Administration

Platform admins with a live project catalog can query `GET /api/v1/admin/projects/{id}/state`.
Active means all five observed ResourceQuota hard limits match the catalog. Unavailable includes RBAC or API failures. The deletion check also lists ReplicaSets.
Set `PORTAL_DATABASE_URL` for authenticated catalogs. Use a dedicated PostgreSQL database and a non-superuser role with schema creation rights. The API applies numbered SQL files in `app/db` on startup under a transaction advisory lock. Add a new numbered file for future changes. Both replicas use the same database. Configuration failures block startup and database errors cannot restore access from stale session claims.

`GET /api/v1/admin/projects/{id}/members` lists members for administrators and project owners. Filter by username substring with `q` and by exact role with `role`. Use `first` for the offset. The 51st row signals another page. Same-origin POST accepts add, update or remove. Send the exact portal username and the role (viewer, developer or owner). Update and remove also require member_id and previous role. Only administrators can change owner assignments. Each write appends an event in the same transaction. The first sign-in registers the user by issuer and subject without granting project access. Assign roles in Projects → Members.

To run the PostgreSQL integration tests, set `TEST_DATABASE_URL` to a disposable database and run `uv run pytest`. Tests create tables and synthetic records. Never point the tests at a live database.

GET `/api/v1/admin/projects/{id}/delete-check` returns the workload inventory and Namespace UID. Permanent deletion checks them again.
Archival excludes the project from the active catalog. Historical membership records remain in PostgreSQL.

Creating a project or changing its development quota requires live Kubernetes node access.
The API subtracts the platform reserve from allocatable CPU and memory on Ready,
uncordoned nodes. Grant only `list` on core `nodes` to the backend using
`clusters/main/rbac/portal-node-reader.yaml`. Prometheus outages leave usage unknown
and set `metrics_available=false` in the detailed response. An unavailable Kubernetes
inventory blocks budget changes. Headroom and actual usage still require Prometheus.
The cluster totals still include all nodes. This estimate ignores workload-specific
placement constraints. When over budget, reductions without increases in any quota
field or reserve dimension remain possible, subject to live usage and minimums.
Active project request quotas must fit this pool in total (422 on excess). Updates replace
the old quota. Limits may exceed the pool. Missing node data or reserve configuration return
503. Renaming and deletion do not require Prometheus.

Admin GET and POST `/api/v1/admin/resource-pool` read and update `pool.json` alongside
`projects.json`. POST takes `previous` and `reserved`, each with integer `cpuMillis` and
`memoryMiB`. The writer checks both files at the Git head before committing. On 409
wait for catalog sync, then reload. This policy does not guarantee Pod scheduling.

### Project quota checks

The API routers live under `app/api/`. `app/services/projects.py` coordinates writes, `app/services/allocation.py` reads resource data and `app/quota.py` converts Kubernetes quantities to integer quota units. `app/main.py` assembles the routers and handles application lifecycle.

Administrators can read the GitOps container defaults at `GET /api/v1/admin/projects/quota-defaults` and current quota consumption at `GET /api/v1/admin/projects/{project_id}/allocated`. The preview reads `limit-range.yaml` from the mounted portal-projects ConfigMap. Usage reads Kubernetes. Deploy the updated ConfigMap before upgrading the API. The same directory contains `deleted.json` for early ID validation. Project IDs follow `^project-[a-z0-9](?:[a-z0-9-]{0,44}[a-z0-9])?$` without trimming. Unicode display names are supported. The writer checks the container defaults from the same Git revision as the proposed change. Quota reductions additionally require live ResourceQuota status for the reduced fields. Below-minimum values return 422. Missing policy or usage data blocks the affected change. The check is a snapshot and cannot lock the namespace during Argo CD reconciliation.

## Shared project renderer

Edit `cluster_config.py`, `project_renderer.py`, `service_renderer.py` and `storage_config.py` in `app/`. The standalone GitOps CLI uses synchronized
copies so it can run without the portal checkout or network. From `portal/backend`,
adjust the GitOps path if the repositories are in separate directories.

```bash
python3 sync_renderer.py ../../gitops
python3 sync_renderer.py ../../gitops --check
(cd ../../gitops && bash projects/check.sh && python3 tests/project-catalog/check.py)
```

Review both diffs. If generated output changed, regenerate it with
`python3 projects/render.py` from the GitOps root and review before merging.
The CLI generates `projects/renderer-version` from `FORMAT_VERSION`. Bump it for
incompatible format changes. A missing or unsupported version returns HTTP 409 on
project writes. Source comments and compatible refactors do not block writes.
The API never runs remote Python.

## Portal management rollout

Follow the [project membership migration procedure](../../docs/매뉴얼/포털-배포.md#프로젝트-권한-이전) before upgrading. Stop older replicas and back up PostgreSQL. Startup migration `024_project_members.sql` copies each effective role to direct project membership and drops the legacy view and group table. Restoring the old backend requires the matching database backup.

- Administrators can inspect `/api/v1/admin/users?q=&page=1` (50 users per page with a case-insensitive username search and a `more` flag), `/api/v1/admin/audit` and `/api/v1/admin/report?days=30`. Keycloak still manages identities and platform administrator access.
- The placement preview requires node capacity and scheduled request metrics. Missing measurements cannot establish fit. The operations report uses start time and current outcome. Capacity and NFS usage are current snapshots.

## Workspace settings and release history

Sync development project policies before upgrading the backend. The portal-workspace Role adds PVC patch access in those namespaces. Startup migration `014_workspace_settings.sql` allows the configure action. Finish upgrading all replicas before enabling the updated UI so create, start, and configure requests share the same advisory lock.

Startup migration `015_workspace_changes.sql` adds an empty JSON object for existing workspace operations. New successful configuration requests record only changed CPU, memory, GPU and approved image aliases. Existing records have no inferred values. Optional `PORTAL_WORKSPACE_IMAGE_NOTES` maps approved image aliases to public tool and version descriptions. The UI also shows the first 12 hexadecimal digits of each image digest.

POST `/api/v1/projects/{project_id}/workspaces/ws-{uid}/settings` accepts the creation fields and the opaque PVC `version` returned by the workspace list. Only the owner of a stopped workspace can update its image or compute settings. The server checks the original name, home size and version. A successful configure operation records the metadata update as verified immediately. It leaves the workspace stopped.

GET `/api/v1/service-operations/history?project=…&environment=…&service=…` returns up to ten recent operations visible to the caller for that service. The comparison uses the previous digest recorded at release time and the resource and exposure values captured from Git before a settings change. Earlier entries may lack previous values.

## Project activity

Deploy the backend first. Startup applies `003_operations.sql` under the existing migration lock. Previous deletion records get stable operation IDs. Create and update tracking begins with this release. Keep the existing portal database and volume.

Use `GET /pipelines?env=all` for both environments. The directory and `GET /pipelines/summary` default to DEV. For shared status across pages, use `GET /pipelines?env=all&health=true`, optionally with `project`, or add `health=true` to the corresponding project catalog. The initial response can have a null check time while workers collect the first readings. Add `view=list` with optional `status`, `sort`, `q`, and `page` for eight grouped rows per page and counts across the entire filtered directory. Use `view=overview` for counts without run details. Legacy summary requests take up to eight entries per environment. Use `GET /projects/{project}/pipelines/{dag}/graph` for the current DEV task dependencies and `pipelines-prod` for PROD. The graph reflects the current DAG definition even when viewing an older run.

The administrator-only `GET /infrastructure/services/portal` reads the development overlay on GitOps main with existing repository credentials, checks the local migration set against `portal_migrations`, and queries kube-state-metrics deployment gauges through Prometheus. Results are cached per replica for 30 seconds. An unavailable upstream leaves its own result unknown. The running tags are derived from active Pod image metrics and can lag a rollout. Check Argo CD health and Kubernetes rollout status before declaring a deployment complete.

Operators can inspect platform sync and health via `GET /infrastructure/services/gitops`. Container images and restart counts require the corresponding kube-state-metrics pod metrics.

For the pipeline directory and project Activity, deploy all backend replicas before the frontend. Startup migration `016_pipeline_activity.sql` adds `pipeline_operations` and the `activity_feed` view. The existing management view remains available during rollout. Migration `017_pipeline_environment.sql` separates environment history. Migration `018_pipeline_monitoring.sql` adds shared snapshots and production release tracking. Startup migration `019_snapshot_backoff.sql` records consecutive collection failures. Migration `020_snapshot_history.sql` keeps the last observed run state and time separately from the current result. Migration `021_pipeline_milestones.sql` stores production release transitions with the operation. Existing releases retain their recorded status without synthetic transitions. Each failed check increases the delay from 30 seconds up to five minutes. A successful check resets the delay. No new external service is needed. Verify that a second directory read shows a check timestamp after the workers pick up a DAG. If timestamps remain empty or stale, inspect backend worker logs, database connectivity, namespace access and the Airflow binding.

Activity includes portal runs, promotions and rollbacks. Scheduled runs contribute to latest status and do not create portal operations. No task logs or credentials are stored in the snapshot table. Owners and administrators can inspect the five most recent release attempts for the current production namespace at `GET /projects/{project}/pipeline-releases/{dag}`. Check the GitOps commit and production DAG before retrying an unconfirmed submission. Workers never resubmit it.

The backend reserves a request ID per issuer, project, namespace UID and DAG before calling Airflow. Workers claim due rows using `SKIP LOCKED` and check run status without resubmitting. Only one portal submission per issuer, project, namespace UID and DAG can await completion. A manual retry after a lost response reuses the request ID. After 15 minutes without confirmation the operation reports Unconfirmed. New Activity clients request `distinguish_unknown=true` to separate this outcome from failures. Check the original `portal__<request_id>` in Airflow before starting another run.

Deploy all backend replicas before the Activity UI. The existing startup lock protects migration `011_activity.sql`, which adds `workspace_operations` and a read-only `portal_activity` view over the three histories. Existing service and project records remain in place. Workspace history starts at rollout.

GET `/api/v1/activity` supports `q`, `project`, `resource` (project, workspace, deployment, pipeline, registry for administrators), `service`, `environment`, `hours`, `status`, `page` and `operation` (UUID). Each page returns up to 15 summaries. The issuer and project grants restrict both counts and rows. Administrators can read all operations for the issuer, owners can read their projects, and other current members can read their own operations. Detailed project traces remain administrator-only.

GET `/api/v1/activity/running` returns the running count for the same scope. With `watch=true` it also returns up to 30 recently completed summaries from the last hour. The sidebar uses this endpoint independently of list filters.

Migration `012_workspace_verification.sql` adds scheduling and indexes. Roll out all backend replicas before the updated UI. Workers claim up to six pending checks every five seconds using PostgreSQL row locks, then release the connection before reading Kubernetes. No additional worker deployment is required. Existing `done` rows describe request acceptance. New `verified` rows describe observed completion.

For create and start, a ready Deployment replica and a running, ready Pod are required. Restart also checks the operation ID on the replacement Pod. Stop waits for the Deployment and Pods to disappear. Delete additionally waits for the PVC and Service to disappear. Workers retry observations only. When verification exceeds 15 minutes the operation is marked failed. Check the current cluster state before retrying a request.

Platform administrators can read the following endpoints under `/api/v1/admin/operations`.

- GET the collection with `q`, `project`, `kind`, `hours` (24, 168 or 720), `status` and `page` for 15 results per page. Counts cover all matching operations before status filtering and pagination. Use `latest=true` for the latest operation per project excluding completed deletions.
- GET `/{id}` for status and requester. GET `/{id}/events?after=0` for up to 100 events. Advance the cursor to the last event ID while `more` is true.
- GitHub snapshot reads run sequentially and retry a connection timeout once per snapshot. A read or render failure submits no commit. If a write fails, check main and the project deletion marker before retrying the existing operation. Writes are never automatically repeated by the HTTP client.
- Project writes return `operation_id`. Workers verify matching catalog and quota state for up to 15 minutes. A timeout does not undo a Git commit. Row locks with SKIP LOCKED allow replicas to verify different projects independently.
- The project budget counts pending and failed deletions until cleanup completes. The GitOps catalog remains unchanged by this calculation.

The timeline records selected request methods, paths, HTTP statuses and durations. It omits headers, query strings and request and response bodies. The UI offers read-only command examples and never executes them.

Run the database integration tests with `TEST_DATABASE_URL` pointing to a disposable PostgreSQL database. The backend CI job supplies one automatically.

## Project preferences

The startup migration `004_project_preferences.sql` stores favorites and visits per issuer, subject and project. GET `/api/v1/me/projects` returns only accessible catalog entries and aggregate member counts. POST `/api/v1/me/projects/{id}` accepts a single `action` of `favorite`, `unfavorite` or `visit` from the configured portal origin. The [PostgreSQL upsert](https://www.postgresql.org/docs/current/sql-insert.html) preserves the other field when multiple replicas handle requests.

Roll out the updated GitOps validator and all backend replicas before allowing editors to save descriptions. Older catalog readers reject unknown fields. Project descriptions are optional single-line text up to 300 characters. Live mode excludes sample workspace, summary, resource, service and activity endpoints. Use the live usage and infrastructure APIs and the scoped Activity endpoint instead.

### Cluster usage history

`GET /api/v1/overview/history?window=1h` uses the overview viewer policy and requires live infrastructure metrics and Prometheus. It returns aggregate container CPU in cores and memory working set in bytes across nodes, with Unix timestamps in seconds. It exposes no namespace or node labels. Windows 1h, 6h, 24h and 7d use steps of 60, 300, 900 and 3600 seconds respectively. Missing samples are null. Project history remains scoped to an authorized project.

## 프로젝트 영구 삭제와 NFS

포털의 영구 삭제에서 관리자가 확인한 Namespace UID, PVC UID와 PV 이름을 저장한다. 워크로드 종료와 삭제 보호 해제 후 제어면이 승인된 NFS 홈과 프로젝트 파일을 정리한다. 전체 공유 데이터는 유지한다. 별도 PVC, 소유권 변경, 진행 중인 마운트나 정리 실패가 확인되면 완료로 처리하지 않는다. Namespace만 삭제하면 프로젝트 공유 폴더는 남지만 Delete 정책인 개인 홈은 삭제될 수 있다.

업그레이드 시 GitOps와 설치 도구를 함께 갱신하고 NFS 설치를 재실행한 뒤 포털 백엔드와 프론트엔드를 배포한다. 기존 프로젝트나 운영 파일로 삭제를 시험하지 않는다. 절차와 지원 경로는 GitOps의 `platform/storage/README.md`를 확인한다.

### 관리자 권한 및 감사 로그 조회

기존 사용자의 마지막 로그인은 다음 포털 로그인까지 알 수 없다.

- `GET /api/v1/admin/users?sort=recent`는 최근 로그인 순으로 조회한다. 로그인 기록이 없는 계정은 마지막에 표시하고 같은 시각은 사용자명과 사용자 ID 순으로 정렬한다. 기본 정렬은 사용자명과 사용자 ID 순이다.
- `GET /api/v1/admin/users?unassigned=true`는 활성 프로젝트 역할이 없는 계정을 조회한다.
- 사용자 목록의 `roles`는 프로젝트 ID별 역할을 반환한다.
- `GET /api/v1/admin/audit?subject=...`는 해당 사용자의 프로젝트 멤버십 변경 이력을 조회한다. `actor`는 작업자 ID를 필터링한다. CSV에도 같은 조건을 적용한다. `has_group_history`는 현재 인증 발급자의 과거 그룹 감사 기록 존재 여부를 나타낸다.
- `GET /api/v1/admin/audit`는 project, env, event 필터를 지원한다. export=true이면 페이지와 무관하게 최대 5,000건을 CSV로 반환하며 초과 시 HTTP 422를 반환한다. 내보낸 파일에는 사용자 식별자가 포함된다.
