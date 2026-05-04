from __future__ import annotations

from fastapi import APIRouter

from src.datastore import get_db_manager

router = APIRouter(tags=["system"])


@router.get(
    "/health",
    summary="健康检查",
    description="用于确认 API 服务进程是否存活。",
)
async def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get(
    "/db/overview",
    summary="数据库概览",
    description="返回当前数据库表结构概览、缺失表、额外表与关键表行数。",
)
async def db_overview() -> dict:
    db = get_db_manager()
    if db is None:
        return {
            "backend": None,
            "sqlite_path": None,
            "expected_tables": [],
            "actual_tables": [],
            "missing_tables": [],
            "extra_tables": [],
            "row_counts": {},
            "detail": "数据库未初始化",
        }
    return await db.schema_overview()
