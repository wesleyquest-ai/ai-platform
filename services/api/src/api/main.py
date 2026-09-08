from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from api.config import settings

app = FastAPI(title="AI Platform API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.get("/healthz", tags=["system"])
def healthz() -> dict[str, str]:
    return {"status": "ok", "environment": settings.environment}


@app.get("/api/v1/endpoints", tags=["system"])
def endpoints() -> dict[str, str]:
    """Development-only discovery endpoint; protect or remove before production."""
    return {
        "prefect": settings.prefect_api_url,
        "mlflow": settings.mlflow_tracking_uri,
        "minio": settings.minio_endpoint,
    }
