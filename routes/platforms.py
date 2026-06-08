"""Platform API：连接状态与平台数据抓取（带缓存）。"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from src.common.platform import BilibiliAdapter
from src.common.platform.bilibili import bilibili_cookies_from_connection
from src.common.platform import yixiaoer_stats
from src.common import logger
from src.datastore import connection_repository, job_repository, snapshot_repository, stats_repository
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
                "nickname": row.nickname,
                "display_name": row.display_name,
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
    # 综合互动率 =（点赞+投币+收藏+分享+评论+弹幕）/ 播放，含全部互动信号
    total_interactions = sum(
        int(v.get(k) or 0)
        for v in videos
        for k in ("likes", "coins", "favorites", "shares", "comments", "danmaku")
    )
    engagement_rate = (
        round(total_interactions / total_views * 100, 2) if total_views > 0 else 0.0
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


# 落库为 platform_stats 时序的指标字段（视频条目里存在且为数值才记）
_BILI_METRIC_KEYS = ("views", "likes", "danmaku", "comments", "favorites", "coins", "shares")

# 老视频绝对值（播放/点赞/投币…）每月全量刷新一次：走批量列表、不逐视频 enrich，
# 完播率/粉丝观看率等深度字段经字段级合并保留历史值。
_FULL_REFRESH_DAYS = 30

# 采样器定向 enrich 阈值：仅当某视频播放量较上次「大幅变化」(同时满足比例与绝对量)，
# 才花一次单视频请求刷新它的完播率/粉丝观看率等深度数据；全新视频也补一次。
_BIG_CHANGE_RATIO = 0.2   # 较上次增长 ≥20%
_BIG_CHANGE_MIN = 30      # 且绝对增量 ≥30，避免小视频抖动频繁触发


def _merge_videos_by_bvid(
    prev: list[dict[str, Any]],
    fresh: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """按 bvid **字段级**合并历史快照与本次抓取：同 bvid 合并字段、新 bvid 追加、本次未返回的旧视频保留。

    字段级合并（``{**旧, **新}``）的意义：无 enrich 的全量刷新只带基础量（播放/点赞/投币…），
    不含完播率/粉丝观看率等字段——合并时这些深度字段会**保留历史值**而不被抹掉。
    本次抓取的排在前、历史独有的接在后，随时间滑动累积成全量本地数据。
    """
    prev_by_id = {str(v.get("bvid") or ""): v for v in prev if v.get("bvid")}
    fresh_ids = {str(v.get("bvid") or "") for v in fresh if v.get("bvid")}
    merged: list[dict[str, Any]] = []
    for v in fresh:
        b = str(v.get("bvid") or "")
        merged.append({**prev_by_id[b], **v} if b and b in prev_by_id else v)
    for v in prev:
        b = str(v.get("bvid") or "")
        if b and b not in fresh_ids:
            merged.append(v)
    return merged


async def _record_bili_video_metrics(videos: list[dict[str, Any]], sampled_at: datetime) -> None:
    """搭便车：把匹配到「已发布任务」的 B站 视频指标写入 platform_stats（时序追踪）。

    best-effort：失败只告警、不影响 B站 数据返回；不发起任何额外平台请求（复用已抓取的 videos）。
    仅记录有对应 job_id（我们发布过）的视频，符合 platform_stats 的 job_id 外键设计。
    """
    try:
        bvid_map = await job_repository.published_bvid_map()
        if not bvid_map:
            return
        samples: list[dict[str, Any]] = []
        for v in videos:
            jid = bvid_map.get(str(v.get("bvid") or ""))
            if not jid:
                continue
            for m in _BILI_METRIC_KEYS:
                val = v.get(m)
                if isinstance(val, (int, float)) and not isinstance(val, bool):
                    samples.append({
                        "job_id": jid, "platform": "bilibili",
                        "metric": m, "value": val, "sampled_at": sampled_at,
                    })
        n = await stats_repository.append_metrics(samples)
        if n:
            logger.info(
                "B站 指标时序落库 %d 条（%d 个已发布视频）",
                n, len({s["job_id"] for s in samples}),
                layer="PLATFORM", component="BiliStats",
            )
    except Exception as e:  # noqa: BLE001
        logger.warning("B站 指标时序落库失败（忽略）：%s", e, layer="PLATFORM", component="BiliStats")


async def _sample_one_bili(row) -> None:
    """后台小时级采样单账号：批量列表(无 enrich)→ 字段级并入快照 + 落绝对值时序。"""
    cookies = bilibili_cookies_from_connection(row)
    adapter = BilibiliAdapter(
        sessdata=cookies.get("SESSDATA", ""),
        bili_jct=cookies.get("bili_jct", ""),
        dedeuserid=cookies.get("DedeUserID", ""),
    )
    await adapter.authenticate()
    channel = await adapter.fetch_channel_stats()
    if row.nickname:
        channel["name"] = row.nickname
    videos = await adapter.fetch_all_videos_with_stats(max_pages=200, page_size=30, enrich_archive=False)

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    snap_key = f"full_data_{row.data_id}"
    snap = await snapshot_repository.get_snapshot("bilibili", snap_key)
    prev = (snap.payload or {}).get("videos") if snap else None
    prev_list = prev if isinstance(prev, list) else []
    prev_by_id = {str(v.get("bvid") or ""): v for v in prev_list if v.get("bvid")}

    # 以视频为单位：仅对播放量大幅变化的视频(及全新视频)单独 enrich，刷新完播率/粉丝观看率
    enriched_n = 0
    for v in videos:
        b = str(v.get("bvid") or "")
        if not b:
            continue
        pv = prev_by_id.get(b)
        if pv is None:
            big = True   # 全新视频，补一次深度数据
        else:
            old = pv.get("views") or 0
            delta = (v.get("views") or 0) - old
            big = old > 0 and delta >= _BIG_CHANGE_MIN and delta / old >= _BIG_CHANGE_RATIO
        if big:
            try:
                v.update(await adapter._fetch_archive_creative_stats(b))
                enriched_n += 1
            except Exception:  # noqa: BLE001
                pass

    merged = _merge_videos_by_bvid(prev_list, videos)  # 字段级:保留完播率等

    payload = _build_bilibili_dashboard_payload(channel=channel, videos=merged)
    payload["meta"] = {
        "cache": "miss", "fetched_at": now.isoformat(), "connection_id": row.data_id,
        "fetched_count": len(videos), "accumulated_count": len(merged),
        "enriched_count": enriched_n, "full_synced_at": now.isoformat(), "sampler": True,
    }
    await snapshot_repository.upsert_snapshot(
        provider="bilibili", key=snap_key, payload=payload, fetched_at=now, updated_at=now,
    )
    await _record_bili_video_metrics(videos, now)


async def sample_all_bili_once() -> int:
    """对所有 B站 连接各采样一次（供后台小时级任务调用）。返回成功账号数。"""
    rows = [r for r in await connection_repository.list_all() if r.provider == "bilibili"]
    ok = 0
    for r in rows:
        try:
            await _sample_one_bili(r)
            ok += 1
        except Exception as e:  # noqa: BLE001
            logger.warning(
                "B站 后台采样失败 conn=%s: %s", r.nickname or r.data_id, e,
                layer="PLATFORM", component="BiliSampler",
            )
    if rows:
        logger.info(
            "B站 后台采样完成 %d/%d 账号(快照+时序已更新)", ok, len(rows),
            layer="PLATFORM", component="BiliSampler",
        )
    return ok


# 蚁小二作品指标 → 统一字段（各平台 contentData 字段名不同，缺失按 0 计）
_YXE_VIEW_KEYS = ("play",)
_YXE_LIKE_KEYS = ("great", "like")          # 抖音/视频号=great、快手=like（各平台二选一，不会重复计）
_YXE_COMMENT_KEYS = ("comment",)
_YXE_SHARE_KEYS = ("share", "forward")      # 视频号 forward=转发，并入分享
_YXE_FAV_KEYS = ("collect",)                # 收藏（抖音/快手有，视频号无）


def _yxe_sum(works: list[dict[str, Any]], keys: tuple[str, ...]) -> float:
    total = 0.0
    for w in works:
        m = w.get("metrics") or {}
        for k in keys:
            v = m.get(k)
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                total += v
    return total


def _build_yixiaoer_dashboard_payload(
    provider: str,
    account_id: str,
    overview: dict[str, Any] | None,
    content: dict[str, Any],
) -> dict[str, Any]:
    """组装蚁小二账号数据看板 payload：统一 summary + 账号概览原生时序 + 动态列作品表。"""
    works = content.get("works") or []
    head = content.get("head") or []
    head_keys = {h.get("key") for h in head}

    total_views = _yxe_sum(works, _YXE_VIEW_KEYS)
    total_likes = _yxe_sum(works, _YXE_LIKE_KEYS)
    total_comments = _yxe_sum(works, _YXE_COMMENT_KEYS)
    total_shares = _yxe_sum(works, _YXE_SHARE_KEYS)
    total_favorites = _yxe_sum(works, _YXE_FAV_KEYS)
    video_count = len(works)
    avg_views = round(total_views / video_count, 2) if video_count else 0.0
    # 综合互动率 =（点赞+收藏+分享+评论）/ 播放（蚁小二无投币/弹幕），口径与 B站 综合互动率一致
    engagement = round(
        (total_likes + total_favorites + total_shares + total_comments) / total_views * 100, 2
    ) if total_views else 0.0

    # 评估有效播放时长：仅视频号有「均播放时长」(playTime, 秒)；Σ(播放 × 均播时长)
    effective_hours: float | None = None
    if "playTime" in head_keys:
        eff_sec = 0.0
        for w in works:
            m = w.get("metrics") or {}
            play = m.get("play") or 0
            ptime = m.get("playTime") or 0
            if isinstance(play, (int, float)) and isinstance(ptime, (int, float)):
                eff_sec += play * ptime
        effective_hours = round(eff_sec / 3600, 1)

    om = (overview or {}).get("metrics") or {}
    follower = None
    for k in ("totalFansCount", "fansCount"):
        if om.get(k) and om[k].get("value") is not None:
            follower = om[k]["value"]
            break

    # 账号概览原生按日时序（仅保留有数据点的指标，供前端增长曲线选择）
    series = [
        {"key": k, "name": v.get("name") or k, "points": v.get("series") or []}
        for k, v in om.items()
        if v.get("series")
    ]

    channel = {
        "name": (overview or {}).get("name") or "",
        "avatar": (overview or {}).get("avatar") or "",
        "uid": account_id,
        "follower": follower,
    }
    return {
        "provider": provider,
        "channel": channel,
        "summary": {
            "video_count": video_count,
            "total_views": int(total_views),
            "total_likes": int(total_likes),
            "total_comments": int(total_comments),
            "total_shares": int(total_shares),
            "follower_count": int(follower) if follower is not None else None,
            "avg_views_per_video": avg_views,
            "engagement_rate_pct": engagement,
            "effective_hours": effective_hours,
            # 账号级封面点击率（抖音独有；用于补足抖音无完播率时的第 8 个诊断）
            "cover_click_ratio": (om.get("coverClickRatio") or {}).get("value"),
        },
        "series": series,
        "head": head,
        "works": works,
    }


@router.get(
    "/yixiaoer",
    summary="蚁小二账号统计数据",
    description=(
        "返回经蚁小二发布账号（抖音/快手/视频号等）的统计看板数据"
        "（summary/series/head/works）。默认走数据库缓存（1小时），force=1 强制刷新。"
    ),
)
async def get_yixiaoer_data(
    connection_id: str = Query(description="蚁小二连接 ID"),
    force: int = Query(default=0, ge=0, le=1, description="是否强制刷新：1=绕过缓存重新抓取"),
) -> dict[str, Any]:
    """蚁小二账号数据端点（缓存 1 小时；force=1 强制刷新）。"""
    row = await connection_repository.get_connection_by_id(connection_id)
    if row is None or not str(row.provider or "").startswith("yixiaoer_"):
        raise HTTPException(status_code=404, detail=f"未找到蚁小二连接 connection_id={connection_id}")
    platform = str(row.refresh_token or "").strip()       # 中文平台名（如「抖音」）
    account_id = str(row.access_token or "").strip()       # platformAccountId
    if not platform or not account_id:
        raise HTTPException(status_code=400, detail="蚁小二连接缺少平台名或账号 ID，无法取数")

    snap_key = f"stats_{connection_id}"
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    snap = await snapshot_repository.get_snapshot(row.provider, snap_key)

    stale = snap is None or (now - snap.fetched_at) >= timedelta(hours=1)
    if snap is not None and not stale and force == 0:
        payload = dict(snap.payload or {})
        payload.setdefault("meta", {})
        payload["meta"].update({
            "cache": "hit",
            "fetched_at": snap.fetched_at.isoformat(),
            "updated_at": snap.updated_at.isoformat(),
        })
        return payload

    try:
        overview = await yixiaoer_stats.fetch_account_overview(platform, account_id)
        content = await yixiaoer_stats.fetch_content_overviews(platform, account_id)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"蚁小二数据拉取失败: {e}") from e

    payload = _build_yixiaoer_dashboard_payload(row.provider, account_id, overview, content)
    payload["meta"] = {
        "cache": "miss", "fetched_at": now.isoformat(), "forced": bool(force),
        "connection_id": connection_id, "platform": platform,
        "has_overview": overview is not None,
    }
    await snapshot_repository.upsert_snapshot(
        provider=row.provider, key=snap_key, payload=payload, fetched_at=now, updated_at=now,
    )
    return payload


@router.get(
    "/bilibili/series",
    summary="B站账号级增长趋势",
    description="把已发布视频的 platform_stats 时序聚合成账号级增长曲线（按小时 LOCF 求和）。",
)
async def get_bilibili_series(
    connection_id: str | None = Query(default=None, description="bilibili 连接 ID，不传则取最近更新的"),
) -> dict[str, Any]:
    """返回 ``{series:[{metric,name,points:[{date,value}]}]}``，供前端增长趋势图。"""
    if connection_id:
        row = await connection_repository.get_connection_by_id(connection_id)
        if row is None or row.provider != "bilibili":
            raise HTTPException(status_code=404, detail=f"未找到 bilibili 连接 connection_id={connection_id}")
    else:
        row = _pick_bilibili_conn(await connection_repository.list_all())
    if row is None:
        raise HTTPException(status_code=404, detail="未找到 bilibili 凭据")

    # 该账号的视频 bvid（来自缓存快照）→ 映射已发布 job_id → 聚合时序
    snap = await snapshot_repository.get_snapshot("bilibili", f"full_data_{row.data_id}")
    videos = (snap.payload or {}).get("videos") if snap else None
    bvids = {str(v.get("bvid")) for v in videos if v.get("bvid")} if isinstance(videos, list) else set()
    bvid_map = await job_repository.published_bvid_map()
    job_ids = [jid for b, jid in bvid_map.items() if b in bvids] if bvids else list(bvid_map.values())

    series = await stats_repository.aggregate_account_series(job_ids, platform="bilibili")
    return {"series": series, "meta": {"job_count": len(job_ids), "connection_id": row.data_id}}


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

    # 距上次全量基础刷新是否已满 30 天（None=从未，立即全量一次）
    prev_meta = (snap.payload or {}).get("meta") if snap else None
    last_full = prev_meta.get("full_synced_at") if isinstance(prev_meta, dict) else None
    need_full = True
    if last_full:
        try:
            need_full = (now - datetime.fromisoformat(last_full)) >= timedelta(days=_FULL_REFRESH_DAYS)
        except ValueError:
            need_full = True

    cookies = bilibili_cookies_from_connection(row)
    adapter = BilibiliAdapter(
        sessdata=cookies.get("SESSDATA", ""),
        bili_jct=cookies.get("bili_jct", ""),
        dedeuserid=cookies.get("DedeUserID", ""),
    )
    try:
        await adapter.authenticate()
        channel = await adapter.fetch_channel_stats()
        # 账号名优先用库里已存的昵称（登录时已取），nav 名仅作兜底
        if row.nickname:
            channel["name"] = row.nickname
        videos = await adapter.fetch_all_videos_with_stats(
            max_pages=2,
            page_size=20,
            enrich_archive=bool(enrich_archive),
        )
        # 每月一次全量基础刷新 —— 仅在「数据分析」路径(enrich_archive=1)做；
        # 任务管理页的轻量取数(enrich=0，只要封面/审核态)不触发，避免高频轮询打无谓请求
        full_videos = None
        if need_full and enrich_archive:
            full_videos = await adapter.fetch_all_videos_with_stats(
                max_pages=200, page_size=30, enrich_archive=False,
            )
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Bilibili 数据拉取失败: {e}") from e

    # 与历史快照按 bvid 字段级合并：累积全量本地数据；全量基础刷新只更绝对值、保留完播率等字段
    prev_videos = (snap.payload or {}).get("videos") if snap else None
    prev_videos = prev_videos if isinstance(prev_videos, list) else []
    merged_videos = _merge_videos_by_bvid(prev_videos, videos)
    if full_videos:
        merged_videos = _merge_videos_by_bvid(merged_videos, full_videos)
    full_synced_at = now.isoformat() if full_videos else last_full

    payload = _build_bilibili_dashboard_payload(channel=channel, videos=merged_videos)
    payload["meta"] = {
        "cache": "miss", "fetched_at": now.isoformat(), "forced": bool(force),
        "connection_id": row.data_id,
        "fetched_count": len(videos), "accumulated_count": len(merged_videos),
        "full_synced_at": full_synced_at,
    }

    # 搭便车落时序：仅在「数据分析」路径(enrich_archive=1)写，避免任务管理页 60s 轮询把时序灌成分钟级
    if enrich_archive:
        await _record_bili_video_metrics(full_videos if full_videos else videos, now)

    if enrich_archive:
        await snapshot_repository.upsert_snapshot(
            provider="bilibili",
            key=snap_key,
            payload=payload,
            fetched_at=now,
            updated_at=now,
        )

    return payload

