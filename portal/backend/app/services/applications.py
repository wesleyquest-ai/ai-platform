"""Project bindings are resolved from trusted configuration, never from a client URL."""

from dataclasses import dataclass
from urllib.parse import urlsplit

from fastapi import HTTPException

from ..integrations import airflow


@dataclass(frozen=True)
class Application:
    id: str
    name: str
    category: str
    description: str
    path: str | None = None


CATALOG = (
    Application(
        "airflow",
        "Apache Airflow",
        "Data & pipelines",
        "Run and inspect development pipelines.",
        "/pipelines",
    ),
    Application("grafana", "Grafana", "Operations", "Explore namespace metrics and dashboards."),
    Application("argocd", "Argo CD", "Operations", "Inspect GitOps deployments and sync history."),
    Application("mlflow", "MLflow", "Machine learning", "Compare experiments and model versions."),
    Application("langfuse", "Langfuse", "Machine learning", "Inspect traces and evaluations."),
    Application("openmetadata", "OpenMetadata", "Data & pipelines", "Explore datasets and lineage."),
)


def public_link(value):
    if not value:
        return None
    url = str(value)
    parts = urlsplit(url)
    if (
        parts.scheme != "https"
        or not parts.hostname
        or parts.username is not None
        or parts.password is not None
        or parts.query
        or parts.fragment
        or "\\" in url
    ):
        return None
    return url


def connections(ctx, user, project=None):
    if ctx.settings.kubernetes_mode == "demo":
        return
    for key in sorted(ctx.definitions()):
        if (project and key != project) or not user.can_read(key):
            continue
        try:
            cfg, _ = airflow.connection(ctx.settings, key)
        except HTTPException:
            yield key, None, "Unavailable"
            continue
        if cfg and cfg["dags"]:
            yield key, cfg, "Configured"
        elif project:
            yield key, None, "Not connected"


def catalog(ctx, user, *, manage=False, project=None):
    settings = ctx.settings
    urls = {
        "grafana": settings.grafana_namespace_dashboard,
        "argocd": settings.argocd_url,
        **settings.service_urls,
    }
    rows = []
    for app in CATALOG:
        if project and not app.path:
            continue
        links = []
        url = public_link(urls.get(app.id)) if user.admin else None
        if app.id == "airflow":
            for key, cfg, status in connections(ctx, user, project):
                links.append(dict(project=key, status=status, count=len(cfg["dags"]) if cfg else 0))
                if user.admin and cfg and not url:
                    url = public_link(cfg["url"])
        available = any(row["status"] == "Configured" for row in links)
        if not manage and not (available or url):
            continue
        if manage and not project and not (links or url or urls.get(app.id) or app.path):
            continue
        rows.append(
            dict(
                id=app.id,
                name=app.name,
                category=app.category,
                description=app.description,
                path=app.path if available else None,
                url=url,
                connections=links,
                status="Configured"
                if available or url
                else "Unavailable"
                if any(row["status"] == "Unavailable" for row in links) or urls.get(app.id)
                else "Not connected",
            )
        )
    return {"items": rows}
