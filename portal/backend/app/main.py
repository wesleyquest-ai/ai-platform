import asyncio
import logging
from contextlib import asynccontextmanager

import psycopg
from fastapi import APIRouter, Depends, FastAPI, Response
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from psycopg_pool import PoolTimeout
from redis.exceptions import RedisError

from .api import (
    activity,
    administration,
    applications,
    delivery,
    editor,
    management,
    members,
    operations,
    overview,
    pipelines,
    preferences,
    projects,
    promotions,
    registries,
    releases,
    service_access,
    service_operations,
    service_settings,
    services,
    workspaces,
)
from .api import infrastructure as infrastructure_api
from .api.dependencies import Context
from .core.auth import Authentication
from .core.config import Settings
from .core.schemas import Health
from .db import Memberships
from .services import deletions, periodic, pipeline_activity, pipeline_monitor
from .services import operations as changes
from .services import registry as service_registry
from .services import workspaces as workspace_service

logger = logging.getLogger(__name__)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    auth = Authentication(settings)
    auth.projects_file = settings.projects_file
    if settings.database_url and auth.issuer:
        auth.memberships = Memberships(settings.database_url.get_secret_value(), auth.issuer)

    async def prevent_caching(response: Response) -> None:
        response.headers["Cache-Control"] = "no-store"

    api = APIRouter(prefix="/api/v1", dependencies=[Depends(auth.require_user), Depends(prevent_caching)])
    public = APIRouter(prefix="/api/v1")

    @public.get("/health")
    def health() -> Health:
        return Health()

    ctx = Context(settings, auth)
    for module in (
        activity,
        overview,
        infrastructure_api,
        projects,
        promotions,
        registries,
        releases,
        service_settings,
        service_operations,
        services,
        administration,
        applications,
        delivery,
        members,
        management,
        operations,
        pipelines,
        preferences,
        workspaces,
    ):
        api.include_router(module.router(ctx))

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        cleanup = None
        try:
            if auth.memberships:
                await auth.memberships.open()
                if settings.projects_file:
                    if settings.workspace_enabled or settings.identity_issuer:
                        await auth.memberships.check_identity()
                    cleanup = asyncio.gather(
                        deletions.worker(auth.memberships, settings),
                        changes.worker(auth.memberships, settings, promotions.first_sync),
                        periodic.worker(ctx, "registry", service_registry.scan),
                        delivery.worker(ctx),
                        workspace_service.verify_worker(ctx),
                        pipeline_activity.worker(ctx),
                        pipeline_monitor.worker(ctx, pipeline_monitor.refresh, 2),
                        pipeline_monitor.worker(ctx, pipeline_monitor.reconcile, 5),
                        *(
                            [periodic.worker(ctx, "workspaces", workspace_service.scan)]
                            if settings.workspace_enabled
                            else []
                        ),
                    )
            elif auth.issuer and settings.projects_file:
                raise RuntimeError("PORTAL_DATABASE_URL is required for an authenticated project catalog.")
            yield
        finally:
            if cleanup:
                cleanup.cancel()
                await asyncio.gather(cleanup, return_exceptions=True)
            if auth.memberships:
                await auth.memberships.pool.close()
            if auth.redis is not None:
                await auth.redis.aclose()

    app = FastAPI(title="AI Platform Portal API", version="0.1.0", lifespan=lifespan)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, error):
        if "/admin/registries" in request.url.path:
            return JSONResponse({"detail": "Check registry fields and credentials."}, status_code=422)
        if request.method == "POST" and any(p in request.url.path for p in ("/services/", "/promotions/")):
            return JSONResponse(
                {"detail": "Check service fields and variable names. Use Secrets for credentials."},
                status_code=422,
            )
        return await request_validation_exception_handler(request, error)

    @app.exception_handler(psycopg.Error)
    @app.exception_handler(PoolTimeout)
    async def membership_error(request, error):
        logger.warning("Portal database unavailable (%s)", type(error).__name__)
        return JSONResponse(
            {"detail": "Portal membership data unavailable."},
            status_code=503,
            headers={"Cache-Control": "no-store"},
        )

    @app.exception_handler(RedisError)
    async def session_store_error(request, error: RedisError) -> JSONResponse:
        logger.warning("Portal session store unavailable (%s)", type(error).__name__)
        return JSONResponse(
            {"detail": "Sign-in sessions are temporarily unavailable."},
            status_code=503,
            headers={"Cache-Control": "no-store"},
        )

    app.state.authentication = auth
    editor.install(app, api, ctx)
    service_access.install(app, public, ctx)
    app.include_router(public)
    app.include_router(auth.router())
    app.include_router(api)
    return app


app = create_app()
