"""YouTube OAuth — token 写入 datastore.platform_connections。"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import HTMLResponse, RedirectResponse
from src.common import logger
from src.common.oauth_state import create_signed_state, verify_signed_state
from src.datastore import connection_repository
from src.common.platform.youtube_oauth import (
    build_youtube_authorization_url,
    exchange_youtube_code,
    youtube_oauth_settings,
)
from src.web.schemas.common import ApiErrorDetail

router = APIRouter(prefix="/api/auth/youtube", tags=["auth", "youtube"])

# ``responses`` 里只有**顶层**可用 ``model=``；``content`` 下须用 ``schema`` + ``$ref``，否则会触发 OpenAPI 序列化 ModelMetaclass 崩溃。
_API_ERROR_JSON_SCHEMA = {"schema": {"$ref": "#/components/schemas/ApiErrorDetail"}}


def _state_secret() -> str:
    import os

    s = (os.environ.get("APP_OAUTH_STATE_SECRET") or "").strip()
    if not s:
        raise HTTPException(
            status_code=503,
            detail="缺少 APP_OAUTH_STATE_SECRET（写入 .env）",
        )
    return s


@router.get(
    "/authorize",
    summary="发起 YouTube 授权",
    description=(
        "生成并校验 state 后，**302 Redirect** 到 Google OAuth 同意页；"
        "浏览器应跟随 ``Location``，**响应体不是 JSON**。"
    ),
    status_code=302,
    response_class=RedirectResponse,
    responses={
        503: {
            "model": ApiErrorDetail,
            "description": "缺少 APP_OAUTH_STATE_SECRET、YOUTUBE_CLIENT_ID 或 YOUTUBE_REDIRECT_URI",
        },
    },
)
async def youtube_authorize() -> RedirectResponse:
    sec = _state_secret()
    state = create_signed_state(sec)
    st = youtube_oauth_settings()
    if not st["client_id"] or not st["redirect_uri"]:
        raise HTTPException(
            status_code=503,
            detail="缺少 YOUTUBE_CLIENT_ID 或 YOUTUBE_REDIRECT_URI",
        )
    url = build_youtube_authorization_url(
        client_id=st["client_id"],
        redirect_uri=st["redirect_uri"],
        scopes=st["scopes"],
        state=state,
    )
    logger.info("YouTube OAuth → Google", layer="INTERACTION", component="YouTubeOAuth")
    return RedirectResponse(url, status_code=302)


@router.get(
    "/callback",
    summary="YouTube 授权回调",
    description=(
        "Google 重定向到此 URL。"
        "成功时为 **200 text/html**；"
        "若用户拒绝等导致带 ``error`` 查询参数则为 **400 text/html**；"
        "缺少 ``code``/``state``、state 无效为 **400 application/json**（``detail`` 字符串）；"
        "token 交换失败 **502 JSON**；数据库未就绪 **503 JSON**。"
    ),
    response_class=HTMLResponse,
    responses={
        200: {
            "description": "授权成功，返回简短 HTML 提示",
            "content": {"text/html": {"schema": {"type": "string"}}},
        },
        400: {
            "description": "OAuth error（HTML）或缺少参数 / 无效 state（JSON）",
            "content": {
                "text/html": {"schema": {"type": "string"}},
                "application/json": _API_ERROR_JSON_SCHEMA,
            },
        },
        502: {"model": ApiErrorDetail, "description": "用 code 换取 token 失败"},
        503: {"model": ApiErrorDetail, "description": "数据库未初始化"},
    },
)
async def youtube_callback(
    code: str | None = Query(None, description="Google OAuth 回调授权码"),
    state: str | None = Query(None, description="授权请求时生成的 state 签名值"),
    error: str | None = Query(None, description="授权失败时 Google 返回的错误码"),
) -> HTMLResponse:
    if error:
        logger.warning("YouTube OAuth error=%s", error, layer="INTERACTION", component="YouTubeOAuth")
        return HTMLResponse(
            f"<html><body><p>授权失败：<code>{error}</code></p></body></html>",
            status_code=400,
        )
    if not code or not state:
        raise HTTPException(status_code=400, detail="缺少 code 或 state")

    if not verify_signed_state(_state_secret(), state):
        raise HTTPException(status_code=400, detail="无效或已过期的 state")

    st = youtube_oauth_settings()

    try:
        tok = await exchange_youtube_code(code, st)
    except Exception as e:  # noqa: BLE001
        logger.error("YouTube token 交换失败 err=%s", e, layer="INTERACTION", component="YouTubeOAuth")
        raise HTTPException(status_code=502, detail=f"token 交换失败: {e}") from e

    access = tok.get("access_token") or ""
    refresh = tok.get("refresh_token")
    expires_in = int(tok.get("expires_in") or 0)
    expires_at: datetime | None = None
    if expires_in > 0:
        expires_at = datetime.now(timezone.utc) + timedelta(seconds=expires_in)

    await connection_repository.upsert_connection(
        provider="youtube",
        display_name="youtube",
        access_token=access,
        refresh_token=refresh,
        token_expires_at=expires_at,
        updated_at=datetime.now(timezone.utc),
    )

    logger.info("YouTube OAuth 完成", layer="INTERACTION", component="YouTubeOAuth")
    return HTMLResponse(
        "<html><body><p>YouTube 已授权，可关闭此页。</p></body></html>"
    )
