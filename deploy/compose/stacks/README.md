# Compose stacks

Compose development deployments are selected with `STACK`:

```bash
make compose-up STACK=mlops
```

`mlops.yaml` is the currently implemented stack and contains the shared core
plus MLOps services. Future `metadata` and `full` stack entrypoints must reuse
the same application images as Kubernetes and must not duplicate service
definitions merely to create a `full` file. Add them after the Metadata
application contracts and supported OpenMetadata/OpenSearch versions have been
selected.
