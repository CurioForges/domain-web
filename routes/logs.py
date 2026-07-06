"""系统日志查询接口:供前端「系统日志」页动态展示(增量轮询,与库增长同步)。

日志由 logger.DBHandler 逐条即时入库(终端专用刷新行已被过滤,不在库中);
前端首屏拉最近 N 条,之后带 after_id 增量轮询,即得到与 DB 同步的实时流。
"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import select

from src.common import logger as gcp_logger
from src.common.logger import DEFAULT_LAYER_LABELS
from src.datastore.models import Log
from src.datastore.service import get_db_manager

router = APIRouter(prefix="/api/v1/logs", tags=["logs"])


@router.get("/meta", summary="日志层级/级别枚举(供过滤器)")
async def logs_meta() -> dict[str, Any]:
    return {
        "layers": [{"key": k, "label": v} for k, v in DEFAULT_LAYER_LABELS.items() if k != "MODEL"],
        "levels": ["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"],
    }


@router.get("/stream", summary="实时日志推流(SSE:入库即推,前端零轮询)")
async def stream_logs(
    level: str | None = Query(default=None, description="级别过滤,逗号分隔"),
    layer: str | None = Query(default=None, description="层级过滤,逗号分隔(ENGINE 含旧 MODEL)"),
) -> StreamingResponse:
    """SSE 长连接:日志逐条入库后立即广播到此流。断线由 EventSource 自动重连,
    重连间隙的缺口由前端 onopen 时重拉首屏补齐。25s 无新日志发一次心跳注释防代理断连。"""
    lv = {s.strip().upper() for s in (level or "").split(",") if s.strip()} or None
    ly = {s.strip().upper() for s in (layer or "").split(",") if s.strip()} or None
    if ly and "ENGINE" in ly:
        ly.add("MODEL")

    handler = gcp_logger.get_db_handler()

    async def gen():
        if handler is None:
            yield ": db logging disabled\n\n"
            return
        q = handler.subscribe()
        try:
            yield ": connected\n\n"
            while True:
                try:
                    e = await asyncio.wait_for(q.get(), timeout=25.0)
                except asyncio.TimeoutError:
                    yield ": ping\n\n"   # 心跳,保活
                    continue
                if lv and e.get("level") not in lv:
                    continue
                if ly and e.get("layer") not in ly:
                    continue
                ts = e.get("ts")
                payload = {
                    "seq": e.get("seq"),
                    "ts": (ts.isoformat() if hasattr(ts, "isoformat") else str(ts)),  # aware UTC,含 +00:00
                    "level": e.get("level"), "layer": e.get("layer"),
                    "layer_label": DEFAULT_LAYER_LABELS.get(e.get("layer"), DEFAULT_LAYER_LABELS["UNKNOWN"]),
                    "component": e.get("component"), "job_id": e.get("job_id"),
                    "message": e.get("message"),
                    "extra": e.get("extra"),   # span/phase:前端"进行中"卡配对覆盖用
                }
                yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
        finally:
            handler.unsubscribe(q)

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get("", summary="查询日志(过滤 + 增量)")
async def list_logs(
    after_id: int | None = Query(default=None, description="增量拉取:只要 id 大于此值的新日志(轮询用)"),
    before_id: int | None = Query(default=None, description="向前翻页:只要 id 小于此值的旧日志"),
    level: str | None = Query(default=None, description="级别过滤,逗号分隔(INFO,WARNING,ERROR)"),
    layer: str | None = Query(default=None, description="层级过滤,逗号分隔(PIPELINE,ENGINE,…;ENGINE 含旧 MODEL)"),
    job_id: str | None = Query(default=None, description="按任务过滤"),
    since: datetime | None = Query(default=None, description="起始时间(UTC)"),
    until: datetime | None = Query(default=None, description="截止时间(UTC)"),
    limit: int = Query(default=200, ge=1, le=1000),
) -> dict[str, Any]:
    """返回按 id 升序的日志行。增量轮询:传上次响应的 last_id 为 after_id。"""
    db = get_db_manager()
    if db is None:
        return {"items": [], "last_id": after_id or 0}

    stmt = select(Log)
    if after_id is not None:
        stmt = stmt.where(Log.id > after_id)
    if before_id is not None:
        stmt = stmt.where(Log.id < before_id)
    if level:
        stmt = stmt.where(Log.level.in_([s.strip().upper() for s in level.split(",") if s.strip()]))
    if layer:
        keys = {s.strip().upper() for s in layer.split(",") if s.strip()}
        if "ENGINE" in keys:
            keys.add("MODEL")   # 旧引擎日志 layer=MODEL,展示同属引擎层
        stmt = stmt.where(Log.layer.in_(sorted(keys)))
    if job_id:
        stmt = stmt.where(Log.job_id == job_id)
    if since is not None:
        stmt = stmt.where(Log.ts >= since.replace(tzinfo=None))
    if until is not None:
        stmt = stmt.where(Log.ts <= until.replace(tzinfo=None))

    # 无 after_id(首屏/翻页)取最新的 limit 条;增量则按升序直接取
    if after_id is None:
        stmt = stmt.order_by(Log.id.desc()).limit(limit)
    else:
        stmt = stmt.order_by(Log.id.asc()).limit(limit)

    async with db.session() as session:
        rows = list((await session.execute(stmt)).scalars())
    if after_id is None:
        rows.reverse()   # 统一升序输出

    items = [{
        "id": r.id, "ts": (r.ts.isoformat() + "+00:00") if r.ts else None,   # 库存 naive UTC,补时区标记
        "level": r.level, "layer": r.layer,
        "layer_label": DEFAULT_LAYER_LABELS.get(r.layer, DEFAULT_LAYER_LABELS["UNKNOWN"]),
        "component": r.component, "job_id": r.job_id, "message": r.message,
        "extra": r.extra,   # span/phase(引擎开始/完成配对)
    } for r in rows]
    return {"items": items, "last_id": items[-1]["id"] if items else (after_id or 0)}
