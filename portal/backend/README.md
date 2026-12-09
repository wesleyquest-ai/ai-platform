# Portal backend

Run with Python 3.12 and uv. See the [portal README](../README.md) for development, checks, and container commands.

The API serves read-only demo data from `app/demo.py`. Pydantic response models are in `app/schemas.py`. All application routes are versioned under `/api/v1`. Swagger UI is available on the backend at `/docs` and the schema is at `/openapi.json`.

Optional settings in `.env` can change the display name of the container registry and enable service links. Links default to absent. From `portal/`, pass this file to the Compose preview with `docker compose --env-file backend/.env up -d --wait`.

```dotenv
PORTAL_REGISTRY_NAME="GitLab Registry"
PORTAL_SERVICE_URLS='{"argocd":"https://argocd.example.test"}'
```

Service keys are `prefect`, `openmetadata`, `mlflow`, `argocd`, `registry`, `postgresql`, and `minio`. These URLs are shown to browser users, so configuration must contain public-facing service addresses without credentials.
