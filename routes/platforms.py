"""Platform API：连接状态与平台数据抓取（带缓存）。"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from src.common.platform import BilibiliAdapter
from src.common.platform.bilibili import bilibili_cookies_from_connection
from src.datastore import connection_repository, snapshot_repository
from src.datastore.models import PlatformConnection  # noqa: F401 — used in _pick_bilibili_conn type hint

router = APIRouter(prefix="/api/v1/platforms", tags=["platforms"])


@router.get(
    "/status",
    summary="平台连接状态",
    description="返回当前已连接平台的凭据状态（是否连接、是否过期、更新时间）。",
)
async def get_platform_status() -> dict[str, Any]:
    """返回当前已连接的平台凭据状态（单用户视角）。"""
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    items: list[dict[str, Any]] = []
    rows = await connection_repository.list_all()

    for row in rows:
        expires_at = row.token_expires_at
        expired = False
        expires_in_sec: int | None = None
        if expires_at is not None:
            expires_in_sec = int((expires_at - now).total_seconds())
            expired = expires_in_sec <= 0
        items.append(
            {
                "data_id": row.data_id,
                "provider": row.provider,
                "connected": bool(row.access_token),
                "has_refresh": bool(row.refresh_token),
                "token_expires_at": expires_at.isoformat() if expires_at else None,
                "expires_in_sec": expires_in_sec,
                "expired": expired,
                "updated_at": row.updated_at.isoformat(),
            }
        )

    items.sort(key=lambda x: (x["provider"], x["updated_at"]), reverse=False)
    return {"count": len(items), "items": items}


def _pick_bilibili_conn(rows: list[PlatformConnection]) -> PlatformConnection | None:
    cands = [r for r in rows if r.provider == "bilibili"]
    if not cands:
        return None
    cands.sort(key=lambda x: x.updated_at, reverse=True)
    return cands[0]


def _build_bilibili_dashboard_payload(channel: dict[str, Any], videos: list[dict[str, Any]]) -> dict[str, Any]:
    total_videos = len(videos)
    total_views = sum(int(v.get("views") or 0) for v in videos)
    total_likes = sum(int(v.get("likes") or 0) for v in videos)
    total_comments = sum(int(v.get("comments") or 0) for v in videos)
    avg_views = round(total_views / total_videos, 2) if total_videos > 0 else 0.0
    engagement_rate = (
        round((total_likes + total_comments) / total_views * 100, 2) if total_views > 0 else 0.0
    )

    videos_sorted = sorted(videos, key=lambda x: int(x.get("views") or 0), reverse=True)
    top_n = videos_sorted[: min(15, len(videos_sorted))]
    chart_top_videos = [
        {
            "bvid": v.get("bvid"),
            "title": v.get("title"),
            "views": int(v.get("views") or 0),
            "likes": int(v.get("likes") or 0),
            "comments": int(v.get("comments") or 0),
            "favorites": int(v.get("favorites") or 0),
            "coins": int(v.get("coins") or 0),
            "shares": int(v.get("shares") or 0),
            "pub_date": v.get("pub_date"),
        }
        for v in top_n
    ]
    return {
        "provider": "bilibili",
        "channel": channel,
        "summary": {
            "video_count": total_videos,
            "total_views": total_views,
            "follower_count": int(channel.get("follower") or 0),
            "engagement_rate_pct": engagement_rate,
            "avg_views_per_video": avg_views,
            "total_likes": total_likes,
            "total_comments": total_comments,
        },
        "charts": {
            "top_videos": chart_top_videos,
            "views_distribution": [
                {"bvid": v.get("bvid"), "title": v.get("title"), "views": int(v.get("views") or 0)}
                for v in videos_sorted
            ],
        },
        "videos": videos,
    }


@router.get(
    "/bilibili",
    summary="B站全量监控数据",
    description=(
        "返回可直接绘图的频道监控基础数据（summary/charts/videos）。"
        "默认走数据库缓存（1小时），force=1 强制刷新。"
    ),
)
async def get_bilibili_data(
    force: int = Query(default=0, ge=0, le=1, description="是否强制刷新：1=绕过缓存重新抓取"),
    enrich_archive: int = Query(
        default=1, ge=0, le=1, description="是否补充创作中心深度指标（0=跳过）"
    ),
    connection_id: str | None = Query(default=None, description="指定使用的 bilibili 连接 ID，不传则取最近更新的"),
) -> dict[str, Any]:
    """B站全量监控数据端点（缓存 1 小时；force=1 强制刷新）。"""
    if connection_id:
        row = await connection_repository.get_connection_by_id(connection_id)
        if row is None or row.provider != "bilibili":
            raise HTTPException(status_code=404, detail=f"未找到 bilibili 连接 connection_id={connection_id}")
    else:
        conn_rows = await connection_repository.list_all()
        row = _pick_bilibili_conn(conn_rows)
    if row is None:
        raise HTTPException(status_code=404, detail="未找到 bilibili 凭据，请先走 /api/auth/bilibili")

    snap_key = f"full_data_{row.data_id}"
    now = datetime.now(timezone.utc).replace(tzinfo=None)

    snap = await snapshot_repository.get_snapshot("bilibili", snap_key)

    stale = snap is None or (now - snap.fetched_at) >= timedelta(hours=1)
    if snap is not None and not stale and force == 0:
        payload = dict(snap.payload or {})
        payload.setdefault("meta", {})
        payload["meta"].update(
            {
                "cache": "hit",
                "fetched_at": snap.fetched_at.isoformat(),
                "updated_at": snap.updated_at.isoformat(),
            }
        )
        return payload

    cookies = bilibili_cookies_from_connection(row)
    adapter = BilibiliAdapter(
        sessdata=cookies.get("SESSDATA", ""),
        bili_jct=cookies.get("bili_jct", ""),
        dedeuserid=cookies.get("DedeUserID", ""),
    )
    try:
        await adapter.authenticate()
        channel = await adapter.fetch_channel_stats()
        videos = await adapter.fetch_all_videos_with_stats(
            max_pages=2,
            page_size=20,
            enrich_archive=bool(enrich_archive),
        )
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Bilibili 数据拉取失败: {e}") from e

    payload = _build_bilibili_dashboard_payload(channel=channel, videos=videos)
    payload["meta"] = {"cache": "miss", "fetched_at": now.isoformat(), "forced": bool(force), "connection_id": row.data_id}

    if enrich_archive:
        await snapshot_repository.upsert_snapshot(
            provider="bilibili",
            key=snap_key,
            payload=payload,
            fetched_at=now,
            updated_at=now,
        )

    return payload

