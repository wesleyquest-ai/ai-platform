# Platform stacks

Helmfile releases are grouped by platform capability rather than deployment
environment.

- `mlops.yaml.gotmpl`: current production entrypoint containing the shared core
  plus PostgreSQL, Prefect, MinIO and MLflow
- `apps.yaml.gotmpl`: platform-owned API and Web applications

When another executable stack is implemented, the shared core will be
extracted into its own Helmfile state and all affected lock files will be
regenerated with `helmfile deps`. The production environment enables stacks in
`deploy/environments/prod/platform.yaml`. The `metadata`, `aiRuntime` and
`observability` keys reserve stable configuration boundaries; their releases
must only be added after supported upstream chart and application image
versions have been selected and validated.
