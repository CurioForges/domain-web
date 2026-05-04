"""Bilibili OAuth（单端点）：取二维码 + 轮询 + 持久化 Cookie。"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import HTMLResponse
from pydantic import BaseModel
from src.common import logger
from src.common.platform.bilibili_oauth import generate_bilibili_qrcode, poll_bilibili_qrcode
from src.datastore import connection_repository
from src.web.schemas.common import ApiErrorDetail

router = APIRouter(prefix="/api/auth", tags=["auth", "bilibili"])


class BilibiliAuthResponse(BaseModel):
    status: str
    qrcode_key: str | None = None
    url: str | None = None
    dedeuserid: str | None = None


@router.get(
    "/bilibili",
    response_model=BilibiliAuthResponse,
    summary="Bilibili 单端点登录",
    description=(
        "多态：**``raw=0``** 且未传 ``qrcode_key`` 时返回 **text/html** 自动扫码页（页面内再请求 ``raw=1`` 取 JSON）；"
        "**``raw=1``** 或已带 ``qrcode_key`` 时为 **application/json**（见 ``BilibiliAuthResponse``）。"
    ),
    responses={
        200: {
            "description": "HTML 登录页或 JSON 状态/二维码",
            "content": {
                "text/html": {
                    "schema": {
                        "type": "string",
                        "description": "raw=0 且无 qrcode_key 时的完整 HTML 文档",
                    },
                },
            },
        },
        502: {"model": ApiErrorDetail, "description": "二维码、轮询或 B 站响应异常"},
        503: {"model": ApiErrorDetail, "description": "数据库未初始化"},
    },
)
async def bilibili_auth(
    qrcode_key: str | None = Query(None, description="二维码 key；不传则先生成"),
    raw: int = Query(0, ge=0, le=1, description="0=返回页面，1=返回 JSON"),
) -> BilibiliAuthResponse | HTMLResponse:
    """唯一授权端点。

    - 浏览器默认（``raw=0`` 且不传 ``qrcode_key``）：返回自动轮询页面（打开即登录流程）
    - 不传 ``qrcode_key`` 且 ``raw=1``：返回二维码信息（``status=waiting`` + ``url`` + ``qrcode_key``）
    - 传 ``qrcode_key``：轮询状态；成功时写库并返回 ``status=success``
    """
    if raw == 0 and not qrcode_key:
        return _bilibili_auto_page()

    if not qrcode_key:
        return await bilibili_qrcode()

    return await bilibili_poll(qrcode_key=qrcode_key)


async def bilibili_qrcode() -> BilibiliAuthResponse:
    try:
        data = await generate_bilibili_qrcode()
    except Exception as e:  # noqa: BLE001
        logger.error("Bilibili 生成二维码失败 err=%s", e, layer="INTERACTION", component="BilibiliOAuth")
        raise HTTPException(status_code=502, detail=f"生成二维码失败: {e}") from e

    url = str(data.get("url") or "")
    qr_key = str(data.get("qrcode_key") or "")
    if not url or not qr_key:
        raise HTTPException(status_code=502, detail="Bilibili 响应缺少二维码字段")
    return BilibiliAuthResponse(status="waiting", qrcode_key=qr_key, url=url)


async def bilibili_poll(qrcode_key: str) -> BilibiliAuthResponse:
    try:
        polled = await poll_bilibili_qrcode(qrcode_key)
    except Exception as e:  # noqa: BLE001
        logger.error("Bilibili 轮询失败 err=%s", e, layer="INTERACTION", component="BilibiliOAuth")
        raise HTTPException(status_code=502, detail=f"轮询失败: {e}") from e

    status = str(polled.get("status") or "unknown")
    if status != "success":
        return BilibiliAuthResponse(status=status, qrcode_key=qrcode_key)

    cookies = polled.get("cookies") or {}
    sess = str(cookies.get("SESSDATA") or "")
    uid = str(cookies.get("DedeUserID") or "")
    if not sess:
        raise HTTPException(status_code=502, detail="扫码成功但未提取到 SESSDATA")

    now = datetime.now(timezone.utc)
    # 约定：access_token=SESSDATA，refresh_token=完整 cookies JSON（便于后续恢复）
    cookies_json = json.dumps(cookies, ensure_ascii=False)
    display_name = f"uid:{uid}" if uid else "bilibili"
    await connection_repository.upsert_connection(
        provider="bilibili",
        display_name=display_name,
        access_token=sess,
        refresh_token=cookies_json,
        token_expires_at=None,
        updated_at=now,
        match_display_name=display_name if uid else None,
    )

    logger.info(
        "[BilibiliOAuth] 登录成功，凭据已写入数据库 uid=%s",
        uid or "unknown",
        layer="INTERACTION",
        component="BilibiliOAuth",
    )
    return BilibiliAuthResponse(status="success", qrcode_key=qrcode_key, dedeuserid=uid or None)


def _bilibili_auto_page() -> HTMLResponse:
    html = f"""<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Bilibili 登录</title>
  <style>
    body {{ font-family: Arial, sans-serif; padding: 24px; }}
    .muted {{ color: #666; }}
    .ok {{ color: #0a7; }}
    .bad {{ color: #c33; }}
    img {{ border: 1px solid #ddd; border-radius: 8px; }}
  </style>
</head>
<body>
  <h3>Bilibili 扫码登录</h3>
  <p class="muted">打开本页后自动生成二维码并轮询状态。</p>
  <div id="box"></div>
  <p id="status">初始化中...</p>
  <script>
    const box = document.getElementById('box');
    const statusEl = document.getElementById('status');
    let timer = null;
    let key = '';
    function setStatus(text, cls='') {{
      statusEl.textContent = text;
      statusEl.className = cls;
    }}
    async function initQr() {{
      const r = await fetch('/api/auth/bilibili?raw=1');
      const d = await r.json();
      if (!d || !d.url || !d.qrcode_key) {{
        throw new Error('二维码响应缺字段');
      }}
      key = d.qrcode_key;
      const imgSrc = 'https://api.qrserver.com/v1/create-qr-code/?size=320x320&data=' + encodeURIComponent(d.url);
      box.innerHTML = `<img src="${{imgSrc}}" width="320" height="320" alt="bilibili qrcode" />`;
      setStatus('请使用 Bilibili App 扫码并确认');
    }}
    async function poll() {{
      if (!key) return;
      const r = await fetch('/api/auth/bilibili?raw=1&qrcode_key=' + encodeURIComponent(key));
      const d = await r.json();
      if (!d || !d.status) {{
        setStatus('状态获取失败', 'bad');
        return;
      }}
      if (d.status === 'success') {{
        setStatus('登录成功，凭据已写入数据库' + (d.dedeuserid ? ` (uid=${{d.dedeuserid}})` : ''), 'ok');
        clearInterval(timer);
        return;
      }}
      if (d.status === 'expired') {{
        setStatus('二维码已过期，请刷新页面重试', 'bad');
        clearInterval(timer);
        return;
      }}
      setStatus('当前状态：' + d.status);
    }}
    (async () => {{
      try {{
        await initQr();
        await poll();
        timer = setInterval(poll, 2000);
      }} catch (e) {{
        setStatus('初始化失败：' + (e && e.message ? e.message : e), 'bad');
      }}
    }})();
  </script>
</body>
</html>"""
    return HTMLResponse(html)

