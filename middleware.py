"""HTTP 中间件 — 鉴权、限流、请求日志、未捕获异常。"""

from __future__ import annotations

import time
from collections import defaultdict

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.types import ASGIApp

from src.common import logger


class AuthMiddleware(BaseHTTPMiddleware):
    def __init__(self, app: ASGIApp, api_keys: set[str] | None = None) -> None:
        super().__init__(app)
        self._api_keys: set[str] = api_keys or set()

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        path = request.url.path
        if path in ("/health", "/docs", "/openapi.json", "/redoc"):
            return await call_next(request)
        if path.startswith("/api/auth/"):
            return await call_next(request)

        api_key = request.headers.get("X-API-Key")
        if not api_key or api_key not in self._api_keys:
            return JSONResponse(
                status_code=401,
                content={"code": 401, "message": "Invalid or missing API key", "detail": None},
            )
        return await call_next(request)


class RateLimiter(BaseHTTPMiddleware):
    def __init__(
        self,
        app: ASGIApp,
        max_requests: int = 60,
        window_seconds: int = 60,
    ) -> None:
        super().__init__(app)
        self._max_requests = max_requests
        self._window = window_seconds
        self._buckets: dict[str, list[float]] = defaultdict(list)

    def _key(self, request: Request) -> str:
        ip = request.client.host if request.client else "unknown"
        return f"{ip}:{request.headers.get('X-API-Key', 'anonymous')}"

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        now = time.monotonic()
        k = self._key(request)
        cutoff = now - self._window
        self._buckets[k] = [t for t in self._buckets[k] if t > cutoff]
        if len(self._buckets[k]) >= self._max_requests:
            return JSONResponse(
                status_code=429,
                content={
                    "code": 429,
                    "message": "Too many requests",
                    "detail": f"Limit: {self._max_requests} per {self._window}s",
                },
            )
        self._buckets[k].append(now)
        return await call_next(request)


class RequestLogger(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        # Request-level access logs are intentionally disabled.
        return await call_next(request)


class ErrorHandler(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        try:
            return await call_next(request)
        except Exception as exc:  # noqa: BLE001
            logger.error(
                "Unhandled: %s",
                exc,
                layer="INTERACTION",
                component="ErrorHandler",
                exc_info=True,
            )
            return JSONResponse(
                status_code=500,
                content={"code": 500, "message": "Internal server error", "detail": str(exc)},
            )
