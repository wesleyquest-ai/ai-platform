import logging
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI, Response
from fastapi.responses import JSONResponse
from redis.exceptions import RedisError

from .api import administration, members, overview, projects
from .api import infrastructure as infrastructure_api
from .api.dependencies import Context
from .auth import Authentication
from .config import Settings
from .schemas import Health

logger = logging.getLogger(__name__)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    auth = Authentication(settings)

    async def prevent_caching(response: Response) -> None:
        response.headers["Cache-Control"] = "no-store"

    api = APIRouter(prefix="/api/v1", dependencies=[Depends(auth.require_user), Depends(prevent_caching)])
    public = APIRouter(prefix="/api/v1")

    @public.get("/health")
    def health() -> Health:
        return Health()

    ctx = Context(settings, auth)
    for module in (overview, infrastructure_api, projects, administration, members):
        api.include_router(module.router(ctx))

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        try:
            yield
        finally:
            if auth.redis is not None:
                await auth.redis.aclose()

    app = FastAPI(title="AI Platform Portal API", version="0.1.0", lifespan=lifespan)

    @app.exception_handler(RedisError)
    async def session_store_error(request, error: RedisError) -> JSONResponse:
        logger.warning("Portal session store unavailable (%s)", type(error).__name__)
        return JSONResponse(
            {"detail": "Sign-in sessions are temporarily unavailable."},
            status_code=503,
            headers={"Cache-Control": "no-store"},
        )

    app.state.authentication = auth
    app.include_router(public)
    app.include_router(auth.router())
    app.include_router(api)
    return app


app = create_app()
