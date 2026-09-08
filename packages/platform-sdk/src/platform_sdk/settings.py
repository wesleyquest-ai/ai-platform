from dataclasses import dataclass


@dataclass(frozen=True)
class PlatformEndpoints:
    prefect_api_url: str
    mlflow_tracking_uri: str
    minio_endpoint: str

