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
    integration: str | None = None
    check: bool = False
    configure: bool = False


CATALOG = (
    Application(
        "airflow",
        "Apache Airflow",
        "Data & pipelines",
        "Run and inspect development and production pipelines.",
        "/pipelines",
        "airflow",
        check=True,
        configure=True,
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


def connections(ctx, user, project=None, env="dev"):
    if ctx.settings.kubernetes_mode == "demo":
        return
    definitions = ctx.definitions()
    for key in sorted(definitions):
        if env == "prod" and not definitions[key].production:
            continue
        if (project and key != project) or not user.can_read(key):
            continue
        try:
            cfg, _ = airflow.connection(ctx.settings, key, env)
        except HTTPException:
            yield key, None, "Unavailable"
            continue
        if cfg:
            yield key, cfg, "Configured" if cfg["dags"] else "No pipelines"
        elif project:
            yield key, None, "Not connected"


def catalog(ctx, user, *, manage=False, project=None, probes=None):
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
        direct = {}
        if app.integration == "airflow":
            for env in ("dev", "prod"):
                if user.admin:
                    configured = public_link(urls.get("airflow-" + env)) or (url if env == "dev" else None)
                    if configured:
                        direct[env] = configured
                for key, cfg, status in connections(ctx, user, project, env):
                    if not cfg and status == "Not connected" and env == "prod":
                        continue
                    if probes is not None and cfg and cfg["dags"] and app.check:
                        probes.append((key, env, cfg["uid"], sorted(cfg["dags"])[0]))
                    links.append(
                        dict(
                            project=key,
                            environment=env,
                            status=status,
                            count=len(cfg["dags"]) if cfg else 0,
                        )
                    )
                    if user.admin and cfg and public_link(cfg["url"]):
                        direct.setdefault(env, public_link(cfg["url"]))
            url = direct.get("dev")
        available = any(row["status"] == "Configured" for row in links)
        unavailable = any(row["status"] == "Unavailable" for row in links)
        if unavailable:
            state = "Degraded" if available else "Unavailable"
        elif available or direct or url:
            state = "Configured"
        elif urls.get(app.id):
            state = "Unavailable"
        else:
            state = "Not connected"
        if not manage and not (available or direct or url):
            continue
        if manage and not project and not (links or url or urls.get(app.id) or app.path):
            continue
        rows.append(
            dict(
                id=app.id,
                name=app.name,
                category=app.category,
                integration=app.integration,
                capabilities=[
                    key
                    for key, enabled in (
                        ("launch", bool(available and app.path)),
                        ("external", bool(url or direct)),
                        ("check", bool(manage and app.check and available)),
                        ("configure", bool(manage and project and user.admin and app.configure)),
                    )
                    if enabled
                ],
                description=app.description,
                path=app.path if available else None,
                url=url,
                connections=links,
                launch_urls=direct,
                status=state,
            )
        )
    return {"items": rows}
