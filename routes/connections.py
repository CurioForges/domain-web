"""Platform Connections API：查询和删除已持久化的平台账号凭据。"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from src.datastore import connection_repository
from src.web.schemas.common import ApiErrorDetail

router = APIRouter(prefix="/api/v1/connections", tags=["connections"])


class ConnectionItem(BaseModel):
    connection_id: str
    provider: str
    display_name: str | None
    nickname: str | None = None


class ConnectionListResponse(BaseModel):
    count: int
    items: list[ConnectionItem]


class DeleteConnectionResponse(BaseModel):
    ok: bool
    deleted: int


@router.get(
    "",
    response_model=ConnectionListResponse,
    summary="列出所有平台账号凭据",
    description="返回 `platform_connections` 全部记录（含多账号），不含 token 明文。",
)
async def list_connections() -> ConnectionListResponse:
    rows = sorted(await connection_repository.list_all(), key=lambda r: r.provider)
    items = [
        ConnectionItem(
            connection_id=r.data_id,
            provider=r.provider,
            display_name=r.display_name,
            nickname=r.nickname,
        )
        for r in rows
    ]
    return ConnectionListResponse(count=len(items), items=items)


@router.delete(
    "/{connection_id}",
    response_model=DeleteConnectionResponse,
    summary="删除平台账号凭据",
    description="按 `connection_id`（data_id）删除一条凭据记录。关联的 `channel_publish_targets` 会因外键 CASCADE 自动删除。",
    responses={404: {"model": ApiErrorDetail, "description": "凭据不存在"}},
)
async def delete_connection(connection_id: str) -> DeleteConnectionResponse:
    deleted = await connection_repository.delete_connection(connection_id)
    if deleted == 0:
        raise HTTPException(status_code=404, detail="凭据不存在")
    return DeleteConnectionResponse(ok=True, deleted=deleted)
