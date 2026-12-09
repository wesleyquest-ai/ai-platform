# Portal backend

Run with Python 3.12 and uv. See the [portal README](../README.md) for development, checks, and container commands.

The API serves read-only demo data from `app/demo.py` by default. Pydantic response models are in `app/schemas.py`. All application routes are versioned under `/api/v1`. Swagger UI is available on the backend at `/docs` and the schema is at `/openapi.json`.

Optional settings in `.env` can change the display name of the container registry and enable service links. Links default to absent. From `portal/`, pass this file to the Compose preview with `docker compose --env-file backend/.env up -d --wait`.

```dotenv
PORTAL_REGISTRY_NAME="GitLab Registry"
PORTAL_SERVICE_URLS='{"argocd":"https://argocd.example.test"}'
```

Service keys are `prefect`, `openmetadata`, `mlflow`, `argocd`, `registry`, `postgresql`, and `minio`. These URLs are shown to browser users, so configuration must contain public-facing service addresses without credentials.


## Read projects from Kubernetes

Live project listing and details are enabled for `project-a` and `project-b` by default when using a Kubernetes connection. Set `PORTAL_KUBERNETES_NAMESPACES` to a JSON array to override that list. Grant the backend identity only the `list` verb on the core API resources `pods` and `resourcequotas` in the selected namespaces. Keep the kubeconfig outside the repository.

From `portal/backend/`:

```bash
export PORTAL_KUBERNETES_MODE=kubeconfig
export PORTAL_KUBECONFIG=/absolute/path/to/project-reader.kubeconfig

kubectl --kubeconfig "$PORTAL_KUBECONFIG" -n project-a get pods,resourcequota
kubectl --kubeconfig "$PORTAL_KUBECONFIG" -n project-b get pods,resourcequota
uv run uvicorn app.main:app --reload
```

In another terminal, start Vite using the [portal README](../README.md). Visit
`http://127.0.0.1:5173/projects/project-a` or `http://127.0.0.1:5173/projects/project-b` on the development machine. The list displays the configured namespaces, Pod counts, and status. It shows `No workloads` when Kubernetes returns zero Pods, and `Unavailable` if a namespace's Pod list could not be read. A successful detail lookup uses the same Pod status logic.

The detail pages show Pods and CPU and memory ResourceQuota entries. Each quota is shown separately because
quotas can overlap. The quota table shows Kubernetes quota consumption. Configure Prometheus to show measured
CPU and memory in the Actual usage card.

For future in-cluster use, set `PORTAL_KUBERNETES_MODE=in-cluster` and bind the
backend Pod's service account to the same namespaced permissions. Overview, Workspaces,
and demo project details outside the configured namespaces continue serving demo data.
A Kubernetes connection or authorization failure returns an error to the page. Limit this
preview to authorized operators while portal authentication is pending.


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
