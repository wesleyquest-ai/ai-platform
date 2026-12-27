from pathlib import Path
from typing import Literal

from pydantic import Field, HttpUrl, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from .auth import OIDCSettings
from .integrations import kubernetes


class Settings(BaseSettings, OIDCSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="PORTAL_")
    apps_domain: str | None = Field(None, pattern=r"^[a-z0-9-]+(\.[a-z0-9-]+)+$")
    service_urls: dict[str, HttpUrl] = {}
    workspace_pull_secret: Literal["workspace-pull"] | None = None
    workspace_egress: list[dict] = []
    workspace_enabled: bool = False
    workspace_architecture: Literal["amd64", "arm64"] = "amd64"
    workspace_image_notes: dict[str, str] = {}
    workspace_images: dict[str, str] = {}
    workspace_domain: str | None = Field(None, pattern=r"^[a-z0-9-]+(\.[a-z0-9-]+)+$")

    @model_validator(mode="after")
    def workspace_config(self):
        import re

        if self.apps_domain and (
            not self.origin
            or self.origin.scheme != "https"
            or self.origin.host == self.apps_domain
            or self.origin.host.endswith("." + self.apps_domain)
            or self.apps_domain == self.workspace_domain
            or not self.session_redis_url
            or not self.database_url
            or not self.projects_file
            or self.kubernetes_mode != "in-cluster"
        ):
            raise ValueError("Service endpoints require a dedicated domain and authenticated Portal.")
        if self.workspace_enabled and (
            not self.workspace_images
            or not self.workspace_domain
            or not self.session_redis_url
            or not self.origin
            or self.origin.scheme != "https"
            or self.origin.host.endswith("." + self.workspace_domain)
            or not self.database_url
            or not self.projects_file
            or self.kubernetes_mode != "in-cluster"
        ):
            raise ValueError(
                "Workspaces require a dedicated domain, images and authenticated in-cluster Portal."
            )
        for image in self.workspace_images.values():
            if not re.fullmatch(r"[a-z0-9./:_-]+@sha256:[0-9a-f]{64}", image):
                raise ValueError("Pin workspace images by SHA256 digest.")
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
    argocd_url: HttpUrl | None = None
    argocd_token: SecretStr | None = None
    pipelines_dir: Path = Path("/etc/portal/pipelines")
    kubernetes_namespaces: set[str] = set()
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
