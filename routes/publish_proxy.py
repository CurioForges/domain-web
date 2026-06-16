"""发布引擎反向代理：前端只跟主服务说话,主服务从注册表查引擎实时地址转发。

发布引擎(services/publish-engine)端口由调度器动态分配,前端不应感知。
前端调 /api/v1/publish/<path> → 主服务转发到引擎 /api/<path>(含 GET/POST/DELETE、
查询参数、请求体、二进制响应如任务截图)。引擎未运行 → 503。
"""

from __future__ import annotations

import asyncio

import httpx
from fastapi import APIRouter, Request, Response

from src.common import logger
from src.web import services_registry as reg

router = APIRouter(prefix="/api/v1/publish", tags=["publish-engine"])

# 不应原样透传的逐跳头(由 httpx/Starlette 自行管理)
_DROP_HEADERS = {"host", "content-length", "transfer-encoding", "connection"}


@router.post("/callback")
async def publish_callback(request: Request) -> dict:
    """引擎发布任务终态回调入口(非代理):同步数据库,B站章节/字幕走异步 post_submit。

    必须定义在下方 catch-all 代理之前,否则会被原样转发给引擎。
    handle_engine_callback 内部用 asyncio.run,放线程池执行避免与事件循环冲突。
    """
    from src.pipeline.publish_artifacts import handle_engine_callback

    body = await request.json()
    try:
        return await asyncio.to_thread(handle_engine_callback, body)
    except Exception as exc:  # noqa: BLE001
        logger.error(
            "处理引擎发布回调失败 err=%s", exc,
            layer="WEB", component="PublishCallback")
        return {"ok": False, "error": str(exc)}


@router.api_route("/{path:path}", methods=["GET", "POST", "DELETE", "PUT"])
async def proxy(path: str, request: Request) -> Response:
    base = reg.url_of("publish_engine")
    if not base:
        return Response(
            content='{"detail":"发布引擎未运行(未在服务注册表中)"}',
            status_code=503, media_type="application/json",
        )
    url = f"{base}/api/{path}"
    body = await request.body()
    headers = {k: v for k, v in request.headers.items() if k.lower() not in _DROP_HEADERS}
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            r = await client.request(
                request.method, url,
                params=request.query_params, content=body, headers=headers,
            )
    except httpx.HTTPError as exc:
        return Response(
            content=f'{{"detail":"转发发布引擎失败: {exc}"}}',
            status_code=502, media_type="application/json",
        )
    return Response(
        content=r.content,
        status_code=r.status_code,
        media_type=r.headers.get("content-type"),
    )
