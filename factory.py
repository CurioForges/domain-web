"""组装 FastAPI 应用（中间件 + 路由）。"""

from __future__ import annotations

from fastapi import FastAPI

from src.common import get_app_version, get_config
from src.web.config_keys import resolve_api_keys
from src.web.lifespan import lifespan
from src.web.middleware import AuthMiddleware, ErrorHandler, RateLimiter, RequestLogger
from src.web.routes import (
    auth_import_router,
    bilibili_oauth_router,
    connections_router,
    jobs_router,
    monitor_router,
    digest_router,
    logs_router,
    platforms_router,
    publish_proxy_router,
    scheduler_router,
    sysconfig_router,
    system_router,
    youtube_oauth_router,
)


def build_app() -> FastAPI:
    cfg = get_config()
    api_cfg = cfg.get("api") or {}
    enable_api_key_auth = bool(api_cfg.get("enable_api_key_auth", False))

    app = FastAPI(
        title="GCP — Global Content Provider",
        version=get_app_version(),
        description="HTTP 交互层（web）",
        lifespan=lifespan,
    )

    app.add_middleware(RequestLogger)
    app.add_middleware(
        RateLimiter,
        max_requests=api_cfg.get("rate_limit", 60),
        window_seconds=api_cfg.get("rate_window", 1),
    )
    if enable_api_key_auth:
        app.add_middleware(AuthMiddleware, api_keys=resolve_api_keys(cfg))
    app.add_middleware(ErrorHandler)

    app.include_router(auth_import_router)
    app.include_router(system_router)
    app.include_router(youtube_oauth_router)
    app.include_router(bilibili_oauth_router)
    app.include_router(connections_router)
    app.include_router(jobs_router)
    app.include_router(monitor_router)
    app.include_router(platforms_router)
    app.include_router(publish_proxy_router)
    app.include_router(scheduler_router)
    app.include_router(digest_router)
    app.include_router(logs_router)
    app.include_router(sysconfig_router)

    return app
