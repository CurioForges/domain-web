"""闲时预测引擎(LoadScheduler)只读展示接口——供前端图表。"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter
from fastapi.concurrency import run_in_threadpool

from src.engines.load_scheduler_engine import LoadSchedulerEngine

router = APIRouter(prefix="/api/v1/scheduler", tags=["scheduler"])


@router.get("/profile", summary="负载剖面与空闲窗预测")
async def get_profile() -> dict[str, Any]:
    """小时基线剖面 + 当日收缩预测 + 空闲窗 + 推荐启动点(懒折叠,首访稍慢、24h 内走缓存)。"""
    return await run_in_threadpool(lambda: LoadSchedulerEngine().dashboard())
