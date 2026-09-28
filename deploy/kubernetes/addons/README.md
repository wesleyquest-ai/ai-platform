# Kubernetes add-ons

Add-ons are third-party platform capabilities installed through pinned
upstream Helm charts where possible. This repository stores only project
values and integration resources, not copied upstream charts.

Implemented:

- PostgreSQL
- Prefect
- MinIO
- MLflow

Planned stack boundaries:

- metadata: OpenMetadata and OpenSearch
- ai-runtime: vLLM
- observability: Langfuse, Prometheus, Grafana and Loki

Before adding a planned add-on, select a supported upstream version, document
its database and storage dependencies, pin the chart/image version and add
rendering plus smoke tests. Do not silently merge an add-on into the shared
PostgreSQL instance unless that topology is officially supported.
