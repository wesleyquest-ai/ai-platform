from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="AI_PLATFORM_", case_sensitive=False)

    environment: str = "local"
    prefect_api_url: str = "http://prefect-server.ai-platform.svc.cluster.local:4200/api"
    mlflow_tracking_uri: str = "http://mlflow.ai-platform.svc.cluster.local:5000"
    minio_endpoint: str = "http://minio.ai-platform.svc.cluster.local:9000"
    cors_allowed_origins: list[str] = ["http://localhost:3000", "http://ai.localhost"]


settings = Settings()
