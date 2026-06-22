from __future__ import annotations

from fastapi import APIRouter

from src.common import get_app_version
from src.datastore import get_db_manager
from src.web import services_registry as reg

router = APIRouter(tags=["system"])


@router.get(
    "/health",
    summary="健康检查",
    description="用于确认 API 服务进程是否存活;附带主项目版本号(前端展示用)。",
)
async def health() -> dict[str, str]:
    return {"status": "ok", "version": get_app_version()}


@router.get(
    "/api/services",
    summary="子服务端口通报",
    description="返回主服务及各伴随子服务(发布引擎/前端/bgutil)的实时地址。"
                "端口由调度器启动时动态分配,前端/外部据此发现服务,无需手配。",
)
async def services() -> dict[str, dict]:
    return reg.as_dict()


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
