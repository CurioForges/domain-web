"""Channel monitor API（路由层）。"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field, ConfigDict
from src.datastore import monitor_repository, get_db_manager
from src.web.monitor_service import (
    add_channel_config,
    get_channel_feed_data,
    get_recent_videos_data,
    list_channel_configs,
    poll_channel_once,
    remove_channel_config,
)
from src.web.schemas.common import ApiErrorDetail

router = APIRouter(prefix="/api/v1/monitor", tags=["monitor"])


class ChannelAddRequest(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "channel": "https://www.youtube.com/@matthew_berman",
                "auto_job": True,
                "poll_interval": 300,
                "max_duration": 30,
            }
        }
    )

    channel: str = Field(description="YouTube 频道 URL / @handle / UC频道ID，后台自动解析")
    channel_name: str | None = None
    auto_job: bool = False
    poll_interval: int = Field(default=300, ge=60, le=86400, description="自动轮询间隔，单位秒，范围 60-86400（1天）")
    max_duration: str | int = Field(default="all", description="auto_job 时长上限：\"all\" 无限制，整数为分钟数")


@router.post(
    "/channels",
    summary="新增监控频道",
    description="新增一个 YouTube 频道到监控列表（已存在则更新配置）。`max_duration` 限制 auto_job 触发的最大视频时长，`\"all\"` 表示不限制，整数为分钟数。",
)
async def add_channel(body: ChannelAddRequest) -> dict:
    return await add_channel_config(
        channel_input=body.channel,
        channel_name=body.channel_name,
        auto_job=body.auto_job,
        poll_interval=body.poll_interval,
        max_duration=body.max_duration,
    )


@router.get(
    "/channels",
    summary="监控频道列表",
    description="获取已配置的监控频道列表（当前实现为 YouTube 频道ID）。",
)
async def list_channels() -> dict:
    return await list_channel_configs()


@router.delete(
    "/channels/{channel_id}",
    summary="删除监控频道",
    description="按 channel_id 删除监控配置，并清理该频道已缓存视频。",
)
async def remove_channel(channel_id: str) -> dict:
    return await remove_channel_config(channel_id)


@router.get(
    "/channels/{channel_id}/feed",
    summary="频道动态流",
    description="获取某频道已发现视频（按 discovered_at 倒序）。",
)
async def get_channel_feed(
    channel_id: str,
    limit: int = Query(default=20, ge=1, le=200, description="返回条数"),
) -> dict:
    return await get_channel_feed_data(channel_id, limit=limit)


@router.get(
    "/videos/recent",
    summary="全局最近发现视频",
    description="聚合全部监控频道最近发现的视频（按 discovered_at 倒序）。",
)
async def get_recent_videos(
    limit: int = Query(default=50, ge=1, le=500, description="返回条数"),
) -> dict:
    return await get_recent_videos_data(limit=limit)


@router.post(
    "/channels/{channel_id}/poll",
    summary="立即轮询频道",
    description="手动触发一次频道轮询（当前实现为 YouTube 频道抓取并入库）。",
)
async def poll_channel_now(
    channel_id: str,
    max_results: int = Query(default=10, ge=1, le=50, description="本次最多抓取视频数"),
) -> dict:
    return await poll_channel_once(channel_id, max_results=max_results)


# ── 发布目标管理 ──────────────────────────────────────────────────────────────


class PublishTargetAddRequest(BaseModel):
    connection_id: str = Field(description="platform_connections.data_id（调用 GET /api/v1/connections 获取）")


class PublishTargetItem(BaseModel):
    target_id: str
    channel_id: str
    connection_id: str
    provider: str
    display_name: str | None
    nickname: str | None = None
    enabled: bool
    added_at: str | None


class PublishTargetListResponse(BaseModel):
    count: int
    items: list[PublishTargetItem]


class DeleteTargetResponse(BaseModel):
    ok: bool
    deleted: int


@router.get(
    "/targets",
    response_model=PublishTargetListResponse,
    summary="查询全部发布目标（聚合）",
    description="一次返回所有频道的发布目标，供前端聚合，避免逐频道 N+1 请求。",
)
async def list_all_targets() -> PublishTargetListResponse:
    if get_db_manager() is None:
        raise HTTPException(status_code=503, detail="数据库未初始化")
    rows = await monitor_repository.list_all_publish_targets()
    items = [PublishTargetItem(**r) for r in rows]
    return PublishTargetListResponse(count=len(items), items=items)


@router.get(
    "/channels/{channel_id}/targets",
    response_model=PublishTargetListResponse,
    summary="查询频道发布目标",
    description="列出该频道绑定的所有发布目标（含平台账号信息）。",
)
async def list_channel_targets(channel_id: str) -> PublishTargetListResponse:
    if get_db_manager() is None:
        raise HTTPException(status_code=503, detail="数据库未初始化")
    rows = await monitor_repository.list_publish_targets(channel_id)
    items = [PublishTargetItem(**r) for r in rows]
    return PublishTargetListResponse(count=len(items), items=items)


@router.post(
    "/channels/{channel_id}/targets",
    response_model=PublishTargetItem,
    summary="新增发布目标",
    description="为频道绑定一个平台账号（`connection_id`）。同一频道+账号已存在则幂等返回现有记录。",
    responses={404: {"model": ApiErrorDetail, "description": "频道不在监控列表"}},
)
async def add_channel_target(channel_id: str, body: PublishTargetAddRequest) -> PublishTargetItem:
    if get_db_manager() is None:
        raise HTTPException(status_code=503, detail="数据库未初始化")
    if not await monitor_repository.channel_exists(channel_id):
        raise HTTPException(status_code=404, detail="频道不在监控列表，请先 POST /api/v1/monitor/channels")
    now = datetime.now(timezone.utc)
    row = await monitor_repository.add_publish_target(
        channel_id=channel_id,
        connection_id=body.connection_id,
        added_at=now,
    )
    # add_publish_target 返回 _target_to_dict，不含 provider/display_name；补充查一次完整信息
    full = await monitor_repository.list_publish_targets(channel_id)
    for t in full:
        if t["target_id"] == row["target_id"]:
            return PublishTargetItem(**t)
    return PublishTargetItem(
        target_id=row["target_id"],
        channel_id=row["channel_id"],
        connection_id=row["connection_id"],
        provider="",
        display_name=None,
        enabled=bool(row["enabled"]),
        added_at=row.get("added_at"),
    )


@router.delete(
    "/channels/{channel_id}/targets/{target_id}",
    response_model=DeleteTargetResponse,
    summary="删除发布目标",
    description="按 `target_id` 解绑发布目标。",
    responses={404: {"model": ApiErrorDetail, "description": "目标不存在"}},
)
async def remove_channel_target(channel_id: str, target_id: str) -> DeleteTargetResponse:
    if get_db_manager() is None:
        raise HTTPException(status_code=503, detail="数据库未初始化")
    deleted = await monitor_repository.remove_publish_target(target_id)
    if deleted == 0:
        raise HTTPException(status_code=404, detail="发布目标不存在")
    return DeleteTargetResponse(ok=True, deleted=deleted)

