"""Monitor 业务服务：频道监控增删查与轮询落库。"""

from __future__ import annotations

import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from urllib.parse import urlparse

from fastapi import HTTPException
import httpx

from src.common import get_config, logger
from src.web.config_keys import resolve_api_keys
from src.common.platform import YouTubeAdapter
from src.common.platform.youtube_oauth import youtube_oauth_settings
from src.datastore import get_db_manager, monitor_repository, connection_repository

DEFAULT_MONITOR_POLL_INTERVAL = 3600
_CHANNEL_FAILURE_COOLDOWN_UNTIL: dict[str, datetime] = {}


def _to_iso(dt: Any) -> str | None:
    if dt is None:
        return None
    try:
        return dt.isoformat()
    except Exception:
        return str(dt)


async def _http_create_and_run_job(video_url: str, *, channel_id: str | None = None) -> str | None:
    """POST /api/v1/jobs 再 POST /api/v1/jobs/{id}/run（与本机对外 API 一致）。

    ``channel_id`` 通过 ``pipeline_params`` 透传给 manager，manager 写入 ``jobs.channel_id``
    字段，pipeline 发布时据此查 ``channel_publish_targets`` 逐目标投稿。
    """
    cfg = get_config()
    mc, sv = cfg.get("monitor") or {}, cfg.get("server") or {}
    base = (
        str(mc.get("internal_api_base") or os.environ.get("INTERNAL_API_BASE_URL") or "").strip().rstrip("/")
        or f"http://127.0.0.1:{int(sv.get('port', 8000) or 8000)}"
    )
    keys = resolve_api_keys(cfg)
    headers: dict[str, str] = {"X-API-Key": next(iter(keys))} if keys else {}
    lang = (
        str(mc.get("auto_job_target_lang") or os.environ.get("MONITOR_AUTO_JOB_TARGET_LANG") or "").strip()
        or "zh"
    )
    pipeline_params: dict = {}
    if channel_id:
        pipeline_params["channel_id"] = channel_id
    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            r = await client.post(
                f"{base}/api/v1/jobs",
                json={
                    "video_url": video_url,
                    "target_lang": lang,
                    "priority": 5,
                    "pipeline_params": pipeline_params or None,
                },
                headers=headers,
            )
            r.raise_for_status()
            job_id = str((r.json() or {}).get("job_id") or "").strip()
            if not job_id:
                return None
            r2 = await client.post(f"{base}/api/v1/jobs/{job_id}/run", headers=headers)
            if r2.status_code == 409:
                logger.debug("监控 auto_job /run 409（任务已在执行或队列中） job_id=%s", job_id, layer="MONITOR", component="Monitor")
            else:
                r2.raise_for_status()
        return job_id
    except Exception as e:  # noqa: BLE001
        logger.error("监控 auto_job HTTP 失败 err=%s", e, layer="MONITOR", component="Monitor")
        return None


def _youtube_watch_url(video_id: str | None) -> str:
    """标准观看页链接（由 video_id 推导，不落库）。"""
    vid = str(video_id or "").strip()
    if not vid:
        return ""
    return f"https://www.youtube.com/watch?v={vid}"


_UC_ID_RE = re.compile(r"^UC[a-zA-Z0-9_-]{20,}$")
_CHANNEL_ID_IN_HTML_RES = (
    # 页面 head 里最稳定；@handle 页常不出现裸 "channelId":"UC…"
    re.compile(
        r'<link\s+rel="canonical"\s+href="https://www\.youtube\.com/channel/(UC[a-zA-Z0-9_-]{20,})"',
        re.IGNORECASE,
    ),
    re.compile(
        r'<meta\s+property="og:url"\s+content="https://www\.youtube\.com/channel/(UC[a-zA-Z0-9_-]{20,})"',
        re.IGNORECASE,
    ),
    re.compile(r'"channelId"\s*:\s*"(UC[a-zA-Z0-9_-]{20,})"'),
    re.compile(r'"externalId"\s*:\s*"(UC[a-zA-Z0-9_-]{20,})"'),
    re.compile(r'"browseId"\s*:\s*"(UC[a-zA-Z0-9_-]{20,})"'),
)
_OG_TITLE_RE = re.compile(r'<meta\s+property="og:title"\s+content="([^"]+)"', re.IGNORECASE)
_TITLE_TAG_RE = re.compile(r"<title>([^<]+)</title>", re.IGNORECASE)


def _is_uc_channel_id(s: str) -> bool:
    return bool(_UC_ID_RE.match(s.strip()))


def _normalize_channel_probe_url(channel_input: str) -> str:
    raw = channel_input.strip()
    if raw.startswith("http://") or raw.startswith("https://"):
        return raw
    if raw.startswith("@"):
        return f"https://www.youtube.com/{raw}"
    if _is_uc_channel_id(raw):
        return f"https://www.youtube.com/channel/{raw}"
    raise HTTPException(status_code=400, detail="无效频道输入：请传 YouTube URL / @handle / UC频道ID")


def _classify_channel_input(
    channel_input: str,
) -> tuple[Literal["uc", "handle", "unknown"], str]:
    raw = channel_input.strip()
    if _is_uc_channel_id(raw):
        return ("uc", raw)
    if raw.startswith("@"):
        handle = raw.lstrip("@").split("/")[0].strip()
        return ("handle", handle) if handle else ("unknown", raw)
    if raw.startswith("http://") or raw.startswith("https://"):
        u = urlparse(raw)
        parts = [p for p in u.path.split("/") if p]
        for i, p in enumerate(parts):
            if p.startswith("@"):
                h = p[1:].split("/")[0].strip()
                if h:
                    return ("handle", h)
            if p == "channel" and i + 1 < len(parts):
                cid = parts[i + 1]
                if _is_uc_channel_id(cid):
                    return ("uc", cid)
        return ("unknown", raw)
    return ("unknown", raw)


def _extract_channel_name(html: str) -> str | None:
    m = _OG_TITLE_RE.search(html)
    if m:
        name = m.group(1).strip()
        if name:
            return name
    m = _TITLE_TAG_RE.search(html)
    if m:
        title = m.group(1).strip()
        title = title.replace(" - YouTube", "").strip()
        if title:
            return title
    return None


async def _resolve_youtube_via_html(channel_input: str) -> tuple[str, str | None]:
    """网页抓取回退：从最终 URL 或 HTML 内嵌 JSON 提取 UC id。"""
    probe_url = _normalize_channel_probe_url(channel_input)
    try:
        async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
            resp = await client.get(
                probe_url,
                headers={
                    "User-Agent": (
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
                    )
                },
            )
        resp.raise_for_status()
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"解析频道失败（网页）：{e}") from e

    final_url = str(resp.url)
    p = urlparse(final_url)
    parts = [seg for seg in p.path.split("/") if seg]
    if len(parts) >= 2 and parts[0] == "channel" and _is_uc_channel_id(parts[1]):
        return parts[1], _extract_channel_name(resp.text)

    html = resp.text
    for pat in _CHANNEL_ID_IN_HTML_RES:
        m = pat.search(html)
        if m:
            return m.group(1), _extract_channel_name(html)

    raise HTTPException(status_code=502, detail="解析频道失败：未在页面中找到 channel_id")


async def resolve_youtube_channel_identity(
    channel_input: str,
    *,
    oauth_access_token: str | None = None,
    api_key: str | None = None,
) -> tuple[str, str | None]:
    """把 URL / @handle / UCID 解析为标准 channel_id + channel_name。

    优先使用 YouTube Data API（OAuth 或 ``YOUTUBE_API_KEY``），失败时再尝试网页抓取。
    """
    raw = channel_input.strip()
    kind, val = _classify_channel_input(raw)

    tok = (oauth_access_token or "").strip() or None
    key = (api_key or "").strip() or None
    # 令牌优先：你已授权 YouTube 时，优先使用 platform_connections 的 OAuth token。
    # API Key 仅作兜底（例如未授权但配置了 YOUTUBE_API_KEY）。
    adapters: list[YouTubeAdapter] = []
    if tok:
        adapters.append(YouTubeAdapter(access_token=tok))
    if key:
        adapters.append(YouTubeAdapter(api_key=key))

    if kind == "uc":
        for adapter in adapters:
            try:
                return await adapter.resolve_channel_metadata(channel_id=val)
            except Exception as e:  # noqa: BLE001
                logger.warning("YouTube API 解析 UC 失败: %s", e, layer="MONITOR")
                continue
        return val, None

    if kind == "handle" and val:
        for adapter in adapters:
            try:
                return await adapter.resolve_channel_metadata(for_handle=val)
            except Exception as e:  # noqa: BLE001
                logger.warning("YouTube API 解析 handle 失败: %s", e, layer="MONITOR")
                continue

    try:
        return await _resolve_youtube_via_html(raw)
    except HTTPException:
        if not adapters and kind == "handle":
            raise HTTPException(
                status_code=502,
                detail=(
                    "解析频道失败：需要 YouTube OAuth 凭据（连接 YouTube）或环境变量 YOUTUBE_API_KEY，"
                    "否则网页抓取常被拦截而无法解析 @handle。"
                ),
            ) from None
        raise


async def add_channel_config(
    *,
    channel_input: str,
    channel_name: str | None,
    auto_job: bool,
    poll_interval: int,
) -> dict[str, Any]:
    db = get_db_manager()
    if db is None:
        raise HTTPException(status_code=503, detail="数据库未初始化")

    ci = channel_input.strip()
    preview = ci if len(ci) <= 96 else ci[:93] + "…"
    logger.info(
        "监控 登记频道 input=%s auto_job=%s poll_interval=%s",
        preview,
        auto_job,
        poll_interval,
        layer="MONITOR",
        component="Monitor",
    )

    oauth_tok: str | None = None
    yt_row = await connection_repository.get_latest_connection("youtube")
    if yt_row and yt_row.access_token:
        oauth_tok = yt_row.access_token.strip() or None
    api_key = os.environ.get("YOUTUBE_API_KEY", "").strip() or None

    cid, resolved_name = await resolve_youtube_channel_identity(
        channel_input,
        oauth_access_token=oauth_tok,
        api_key=api_key,
    )
    final_name = (channel_name or "").strip() or resolved_name
    now = datetime.now(timezone.utc)
    await monitor_repository.upsert_channel(
        channel_id=cid,
        channel_name=final_name or None,
        auto_job=auto_job,
        poll_interval=poll_interval,
        added_at=now,
    )
    logger.info(
        "DB写入 watched_channels upsert channel_id=%s auto_job=%s poll_interval=%s",
        cid,
        auto_job,
        poll_interval,
        layer="DATASTORE",
        component="MonitorDB",
    )
    return {"ok": True, "channel_id": cid, "channel_name": final_name}


async def list_channel_configs() -> dict[str, Any]:
    db = get_db_manager()
    if db is None:
        raise HTTPException(status_code=503, detail="数据库未初始化")
    logger.info("监控 列出频道配置", layer="MONITOR", component="Monitor")
    items = await monitor_repository.list_channels()
    logger.info(
        "DB读取 watched_channels rows=%s",
        len(items),
        layer="DATASTORE",
        component="MonitorDB",
    )
    return {"count": len(items), "items": items}


async def remove_channel_config(channel_id: str) -> dict[str, Any]:
    db = get_db_manager()
    if db is None:
        raise HTTPException(status_code=503, detail="数据库未初始化")
    logger.info("监控 删除频道 channel_id=%s", channel_id, layer="MONITOR", component="Monitor")
    deleted = await monitor_repository.delete_channel(channel_id)
    logger.info(
        "DB删除 watched_channels channel_id=%s deleted=%s（含 watched_videos 级联清理）",
        channel_id,
        deleted,
        layer="DATASTORE",
        component="MonitorDB",
    )
    return {"ok": True, "deleted_channels": deleted}


async def get_channel_feed_data(channel_id: str, *, limit: int) -> dict[str, Any]:
    db = get_db_manager()
    if db is None:
        raise HTTPException(status_code=503, detail="数据库未初始化")
    logger.info(
        "监控 频道动态 channel_id=%s limit=%s",
        channel_id,
        limit,
        layer="MONITOR",
        component="Monitor",
    )
    rows = await monitor_repository.list_channel_videos(channel_id, limit=limit)
    items = [
        {
            "video_id": r["video_id"],
            "video_url": _youtube_watch_url(r["video_id"]),
            "title": r["title"],
            "description": r.get("description"),
            "duration_sec": int(r["duration"]) if r["duration"] is not None else None,
            "view_count": int(r["view_count"]) if r["view_count"] is not None else None,
            "published_at": r["published_at"],
            "discovered_at": r["discovered_at"],
        }
        for r in rows
    ]
    logger.info(
        "DB读取 watched_videos by channel channel_id=%s rows=%s limit=%s",
        channel_id,
        len(items),
        limit,
        layer="DATASTORE",
        component="MonitorDB",
    )
    return {"channel_id": channel_id, "count": len(items), "items": items}


async def get_recent_videos_data(*, limit: int) -> dict[str, Any]:
    db = get_db_manager()
    if db is None:
        raise HTTPException(status_code=503, detail="数据库未初始化")
    logger.info("监控 全局最近发现视频 limit=%s", limit, layer="MONITOR", component="Monitor")
    rows = await monitor_repository.list_recent_videos(limit=limit)
    items = [
        {
            "channel_id": r["channel_id"],
            "video_id": r["video_id"],
            "video_url": _youtube_watch_url(r["video_id"]),
            "title": r["title"],
            "description": r.get("description"),
            "duration_sec": int(r["duration"]) if r["duration"] is not None else None,
            "view_count": int(r["view_count"]) if r["view_count"] is not None else None,
            "published_at": r["published_at"],
            "discovered_at": r["discovered_at"],
        }
        for r in rows
    ]
    logger.info(
        "DB读取 watched_videos recent rows=%s limit=%s",
        len(items),
        limit,
        layer="DATASTORE",
        component="MonitorDB",
    )
    return {"count": len(items), "items": items}


async def poll_channel_once(channel_id: str, *, max_results: int) -> dict[str, Any]:
    db = get_db_manager()
    if db is None:
        raise HTTPException(status_code=503, detail="数据库未初始化")

    if not await monitor_repository.channel_exists(channel_id):
        raise HTTPException(status_code=404, detail="频道不在监控列表，请先 POST /api/v1/monitor/channels")

    yt_conn = await connection_repository.get_latest_connection("youtube")
    access_token = str(yt_conn.access_token or "").strip() if yt_conn else ""
    refresh_token = yt_conn.refresh_token if yt_conn else None
    api_key = os.environ.get("YOUTUBE_API_KEY", "").strip() or None

    if not access_token and not api_key:
        raise HTTPException(
            status_code=404,
            detail="未找到 YouTube 凭据：请先走 /api/auth/youtube 完成 OAuth，或设置环境变量 YOUTUBE_API_KEY",
        )

    logger.debug(
        "监控 拉取 YouTube 最近视频 channel_id=%s max_results=%s auth=%s",
        channel_id,
        max_results,
        "oauth" if access_token else "api_key",
        layer="MONITOR",
        component="Monitor",
    )
    oauth = youtube_oauth_settings()
    adapter = YouTubeAdapter(
        access_token=access_token,
        api_key=api_key or "",
        refresh_token=refresh_token,
        client_id=(oauth.get("client_id") or "") or None,
        client_secret=(oauth.get("client_secret") or "") or None,
    )

    async def _fetch_recent() -> list[dict[str, Any]]:
        return await adapter.fetch_channel_recent_videos_via_playlist(
            channel_id=channel_id, max_results=max_results
        )

    retried_with_refresh = False
    try:
        recent = await _fetch_recent()
    except httpx.HTTPStatusError as e:
        status = int(e.response.status_code) if e.response is not None else 502
        # OAuth token 过期：尝试 refresh 一次并持久化（仅 OAuth 路径）。
        if status == 401 and access_token and refresh_token and oauth.get("client_id") and oauth.get("client_secret"):
            try:
                await adapter.refresh_token()
                refreshed_token = str(getattr(adapter, "_access_token", "") or "").strip()
                refreshed_expires_at = getattr(adapter, "_access_token_expires_at", None)
                if refreshed_token:
                    await connection_repository.update_access_token(
                        "youtube",
                        access_token=refreshed_token,
                        updated_at=datetime.now(timezone.utc),
                        token_expires_at=refreshed_expires_at,
                    )
                    retried_with_refresh = True
                    recent = await _fetch_recent()
                else:
                    raise HTTPException(
                        status_code=401,
                        detail="YouTube 令牌刷新失败：未获得新的 access_token，请重新授权",
                    ) from e
            except HTTPException:
                raise
            except Exception as refresh_exc:  # noqa: BLE001
                raise HTTPException(
                    status_code=401,
                    detail=f"YouTube 授权已失效且自动刷新失败，请重新授权: {refresh_exc}",
                ) from refresh_exc
        else:
            raise HTTPException(status_code=status, detail=f"YouTube 轮询失败: {type(e).__name__}: {e}") from e
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"YouTube 轮询失败: {type(e).__name__}: {e}") from e

    now = datetime.now(timezone.utc)
    inserted = 0
    updated = 0
    channel_auto_job = await monitor_repository.get_channel_auto_job(channel_id)
    last_polled = await monitor_repository.get_channel_last_polled(channel_id)
    is_first_poll = last_polled is None

    # 批量拉取视频详情（一次 videos.list 替代 N 次 fetch_stats）
    video_ids = [str(item.get("video_id") or "") for item in recent if item.get("video_id")]
    stats_map: dict[str, dict] = {}
    if video_ids:
        try:
            batch = await adapter.fetch_videos_batch(video_ids)
            stats_map = {s["video_id"]: s for s in batch}
        except Exception as e:  # noqa: BLE001
            logger.warning(
                "批量拉取视频详情失败，降级为 search 轻量字段 err=%s",
                e,
                layer="MONITOR",
                component="Monitor",
            )

    for item in recent:
        vid = str(item.get("video_id") or "")
        if not vid:
            continue
        stats = stats_map.get(vid) or item
        pub_raw = str(stats.get("published_at") or item.get("published_at") or "")
        pub_dt = None
        if pub_raw:
            try:
                pub_dt = datetime.fromisoformat(pub_raw.replace("Z", "+00:00"))
            except Exception:
                pub_dt = None
        video_duration = int(stats.get("duration_sec") or 0)
        live_type = str(stats.get("live_broadcast_content") or "none")
        # 预约直播：内容尚不存在（duration=0），不触发任务，仅入库留存 video_id
        is_live_stream = live_type in ("live", "upcoming") and video_duration == 0

        created, premiered = await monitor_repository.upsert_video(
            video_id=vid,
            channel_id=channel_id,
            title=str(stats.get("title") or item.get("title") or ""),
            description=(str(stats.get("description") or "") or None),
            duration=video_duration,
            view_count=int(stats.get("views") or 0),
            published_at=pub_dt,
            discovered_at=now,
            live_broadcast_content=live_type,
        )
        if created:
            inserted += 1
        else:
            updated += 1

        # 触发条件：全新普通视频 或 预约视频刚发布（premiered）
        trigger_job = (created and live_type == "none") or premiered
        if channel_auto_job and not is_first_poll:
            if not trigger_job:
                if created and live_type in ("live", "upcoming"):
                    label = "预约直播" if is_live_stream else "预约视频（尚未发布）"
                    logger.info(
                        "auto_job 跳过：%s video_id=%s",
                        label, vid,
                        layer="MONITOR", component="Monitor",
                    )
            elif is_live_stream:
                pass  # 不应到达（premiered 时 live_type 已为 none）
            elif video_duration > 1800:
                logger.info(
                    "auto_job 跳过：视频时长超过 30 分钟 video_id=%s duration=%s",
                    vid, video_duration,
                    layer="MONITOR", component="Monitor",
                )
            else:
                if premiered:
                    logger.info(
                        "auto_job 触发：预约视频已发布 video_id=%s",
                        vid, layer="MONITOR", component="Monitor",
                    )
                job_id = await _http_create_and_run_job(
                    _youtube_watch_url(vid),
                    channel_id=channel_id,
                )
                if job_id:
                    await monitor_repository.set_watched_video_job_id(vid, job_id)

    await monitor_repository.touch_channel_polled_at(channel_id, now)
    logger.info(
        "DB写入 watched_videos upsert inserted=%s updated=%s channel_id=%s",
        inserted,
        updated,
        channel_id,
        layer="DATASTORE",
        component="MonitorDB",
    )

    logger.debug(
        "YouTube 频道轮询完成 channel=%s inserted=%s updated=%s refreshed=%s",
        channel_id,
        inserted,
        updated,
        retried_with_refresh,
        layer="MONITOR",
        component="Monitor",
    )
    return {
        "ok": True,
        "channel_id": channel_id,
        "fetched": len(recent),
        "inserted": inserted,
        "updated": updated,
        "polled_at": now.isoformat(),
    }


def _parse_iso_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        local_dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if local_dt.tzinfo is None:
            # 兼容历史 SQLite 里无时区时间：统一按 UTC 解释
            return local_dt.replace(tzinfo=timezone.utc)
        return local_dt.astimezone(timezone.utc)
    except Exception:
        return None


async def poll_due_channels_once(*, max_results: int = 1, force_all: bool = False) -> dict[str, Any]:
    """轮询本轮到期频道（供后端内部定时任务调用）。"""
    channels = await monitor_repository.list_channels()
    now = datetime.now(timezone.utc)
    due_channels: list[dict[str, Any]] = []
    skipped_cooldown = 0
    for item in channels:
        channel_id = str(item.get("channel_id") or "").strip()
        if not channel_id:
            continue
        if force_all:
            due_channels.append(item)
            continue
        cooldown_until = _CHANNEL_FAILURE_COOLDOWN_UNTIL.get(channel_id)
        if cooldown_until is not None and cooldown_until > now:
            skipped_cooldown += 1
            continue
        interval = int(item.get("poll_interval") or DEFAULT_MONITOR_POLL_INTERVAL)
        interval = max(60, interval)
        last_polled = _parse_iso_dt(item.get("last_polled"))
        if last_polled is None:
            due_channels.append(item)
            continue
        if (now - last_polled).total_seconds() >= interval:
            due_channels.append(item)

    polled = 0
    inserted = 0
    updated = 0
    failed = 0
    for item in due_channels:
        channel_id = str(item.get("channel_id") or "")
        try:
            result = await poll_channel_once(channel_id, max_results=max_results)
            polled += 1
            inserted += int(result.get("inserted") or 0)
            updated += int(result.get("updated") or 0)
            _CHANNEL_FAILURE_COOLDOWN_UNTIL.pop(channel_id, None)
        except HTTPException as exc:
            failed += 1
            # 凭据失效类错误冷却更长，避免每个 tick 重复打远端接口。
            local_cd_sec = 1800 if int(exc.status_code) == 401 else 300
            _CHANNEL_FAILURE_COOLDOWN_UNTIL[channel_id] = now + timedelta(seconds=local_cd_sec)
            logger.warning(
                "后台轮询频道失败 channel_id=%s status=%s cooldown=%ss detail=%s",
                channel_id,
                exc.status_code,
                local_cd_sec,
                exc.detail,
                layer="MONITOR",
                component="MonitorScheduler",
            )
        except Exception as exc:  # noqa: BLE001
            failed += 1
            _CHANNEL_FAILURE_COOLDOWN_UNTIL[channel_id] = now + timedelta(seconds=300)
            logger.error(
                "后台轮询频道异常 channel_id=%s err=%s",
                channel_id,
                exc,
                layer="MONITOR",
                component="MonitorScheduler",
            )

    return {
        "channels_total": len(channels),
        "channels_due": len(due_channels),
        "channels_skipped_cooldown": skipped_cooldown,
        "channels_polled": polled,
        "channels_failed": failed,
        "inserted": inserted,
        "updated": updated,
    }
