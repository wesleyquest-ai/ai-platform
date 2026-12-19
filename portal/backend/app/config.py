from pathlib import Path
from typing import Literal

from pydantic import Field, HttpUrl, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from .auth import OIDCSettings
from .integrations import kubernetes


class Settings(BaseSettings, OIDCSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="PORTAL_")
    service_urls: dict[str, HttpUrl] = {}
    coder_project_urls: dict[str, HttpUrl] = {}

    coder_create_urls: dict[str, HttpUrl] = {}

    @field_validator("coder_project_urls", "coder_create_urls")
    @classmethod
    def safe_coder_urls(cls, urls):
        for url in urls.values():
            if url.scheme != "https" or url.username or url.password or url.query or url.fragment:
                raise ValueError("Use HTTPS Coder links without credentials, query strings or fragments.")
        return urls

    @model_validator(mode="after")
    def validate_coder_creation(self):
        for key, url in self.coder_create_urls.items():
            project = self.coder_project_urls.get(key)
            if not project or (url.host, url.port) != (project.host, project.port):
                raise ValueError("Coder creation and management must share the same project origin.")
        return self

    registry_name: str = "Container Registry"
    kubernetes_mode: kubernetes.KubernetesMode = "demo"
    kubeconfig: str | None = None
    projects_file: Path | None = None
    gitops_provider: Literal["github", "gitlab"] = "github"
    gitops_base_url: HttpUrl | None = None
    gitops_repository: str | None = Field(
        None, pattern=r"^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)+$"
    )

    @model_validator(mode="after")
    def validate_gitops(self):
        base = self.gitops_base_url
        if self.gitops_provider == "github":
            if (base and str(base) != "https://github.com/") or (self.gitops_repository or "").count(
                "/"
            ) > 1:
                raise ValueError("GitHub requires github.com and owner/repository")
        elif (
            not base
            or base.scheme != "https"
            or base.username
            or base.password
            or base.query
            or base.fragment
            or base.path != "/"
        ):
            raise ValueError("GitLab requires an HTTPS origin without credentials or path")
        return self

    @property
    def gitops_web_url(self):
        if not self.gitops_repository:
            return None
        return str(self.gitops_base_url or "https://github.com/") + self.gitops_repository

    database_url: SecretStr | None = None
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
