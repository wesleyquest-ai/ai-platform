from pathlib import Path

from pydantic import Field, HttpUrl, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from .auth import OIDCSettings
from .integrations import kubernetes


class Settings(BaseSettings, OIDCSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="PORTAL_")
    service_urls: dict[str, HttpUrl] = {}
    coder_project_urls: dict[str, HttpUrl] = {}

    @field_validator("coder_project_urls")
    @classmethod
    def safe_coder_urls(cls, urls):
        for url in urls.values():
            if url.scheme != "https" or url.username or url.password or url.query or url.fragment:
                raise ValueError("Use HTTPS Coder links without credentials, query strings or fragments.")
        return urls

    registry_name: str = "Container Registry"
    kubernetes_mode: kubernetes.KubernetesMode = "demo"
    kubeconfig: str | None = None
    projects_file: Path | None = None
    gitops_repository: str | None = Field(None, pattern=r"^[a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+$")
    member_secret: SecretStr | None = None
    member_admin_url: HttpUrl | None = None
    gitops_write_token: SecretStr | None = None
    kubernetes_namespaces: set[str] = {"project-a", "project-b"}
    grafana_namespace_dashboard: HttpUrl | None = None

    @field_validator("grafana_namespace_dashboard")
    @classmethod
    def safe_dashboard_url(cls, url):
        if url and (url.username or url.password or url.query or url.fragment):
            raise ValueError("Use a dashboard URL without credentials, query strings or fragments.")
        return url

    prometheus_url: HttpUrl | None = None
    infrastructure_enabled: bool = False
    infrastructure_platform_namespaces: set[str] = {"argocd", "monitoring", "portal-dev"}
