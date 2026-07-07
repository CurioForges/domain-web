"""新闻日报「编辑台」接口:资讯池 → 选题(→ 下一期预览)。供前端编辑视角。"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel

from src.datastore import media_repository, news_repository, snapshot_repository

router = APIRouter(prefix="/api/v1/digest", tags=["digest"])

_SETTINGS_PROVIDER, _SETTINGS_KEY = "news_digest", "publish_targets"
_VOICE_KEY = "narrator_voice"   # 主播音色持久设置(steps._narrator_ref 同键读取)


async def get_publish_targets() -> list[str]:
    """日报持久发布目标(connection_id 列表);供 GET /settings 与自动出刊共用。"""
    snap = await snapshot_repository.get_snapshot(_SETTINGS_PROVIDER, _SETTINGS_KEY)
    if snap and isinstance(snap.payload, dict):
        return [str(x).strip() for x in (snap.payload.get("targets") or []) if str(x).strip()]
    return []


async def get_narrator_voice_id() -> str | None:
    """持久选择的主播声纹 asset_id(未设返回 None → 走 config/库第一份)。"""
    snap = await snapshot_repository.get_snapshot(_SETTINGS_PROVIDER, _VOICE_KEY)
    vid = (snap.payload or {}).get("asset_id") if snap else None
    return str(vid).strip() or None if vid else None


class DigestSettings(BaseModel):
    publish_targets: list[str] = []
    narrator_voice_id: str | None = None


@router.get("/settings", summary="日报设置(发布目标 + 主播音色,持久)")
async def get_settings() -> dict[str, Any]:
    return {"publish_targets": await get_publish_targets(),
            "narrator_voice_id": await get_narrator_voice_id()}


@router.put("/settings", summary="保存日报设置(自动+手动出刊共用)")
async def put_settings(body: DigestSettings) -> dict[str, Any]:
    ids = [str(x).strip() for x in body.publish_targets if str(x).strip()]
    now = datetime.utcnow()
    await snapshot_repository.upsert_snapshot(
        provider=_SETTINGS_PROVIDER, key=_SETTINGS_KEY,
        payload={"targets": ids}, fetched_at=now, updated_at=now,
    )
    await snapshot_repository.upsert_snapshot(
        provider=_SETTINGS_PROVIDER, key=_VOICE_KEY,
        payload={"asset_id": (body.narrator_voice_id or "").strip()}, fetched_at=now, updated_at=now,
    )
    return {"publish_targets": ids, "narrator_voice_id": (body.narrator_voice_id or "").strip() or None}


@router.get("/voices", summary="可选主播音色(媒体库 audio:voiceprint 声纹样本)")
async def list_voices() -> dict[str, Any]:
    items = await media_repository.list_assets(category="audio", asset_type="voiceprint")
    return {
        "selected": await get_narrator_voice_id(),
        "items": [{
            "asset_id": a["asset_id"], "label": a["label"] or a["asset_id"][:8],
            "duration_sec": a["duration_sec"],
            "source_channel": (a.get("meta") or {}).get("source_channel"),
            "src_lang": (a.get("meta") or {}).get("src_lang"),
        } for a in items],
    }


@router.get("/voices/{asset_id}/audio", summary="声纹样本试听")
async def voice_audio(asset_id: str) -> FileResponse:
    vp = await media_repository.get_voiceprint(asset_id)
    if vp is None or not Path(vp["file_path"]).exists():
        raise HTTPException(404, "声纹不存在或文件缺失")
    return FileResponse(vp["file_path"], media_type="audio/wav")


def _max_age() -> int:
    from src.common.config import get_config
    return int((get_config().get("news_digest") or {}).get("max_age_hours") or 48)


def _split(items: list[dict[str, Any]]) -> tuple[list, list]:
    dom = [it for it in items if not it.get("intl")]
    itl = [it for it in items if it.get("intl")]
    return dom, itl


@router.get("/pool", summary="资讯池(时效窗内未使用的候选,热度倒序)")
async def get_pool() -> dict[str, Any]:
    items = await news_repository.fresh_unused(_max_age())
    dom, itl = _split(items)
    return {"total": len(items), "domestic": len(dom), "overseas": len(itl), "items": items}


@router.delete("/pool/{url_hash}", summary="删除一条(=排除,移出资讯池、本期不选)")
async def delete_pool_item(url_hash: str) -> dict[str, Any]:
    return {"deleted": await news_repository.delete_item(url_hash)}


@router.post("/pool/{url_hash}/pin", summary="标记一条(置顶必选,强制进入本期输出);pinned=false 取消")
async def pin_pool_item(url_hash: str, pinned: bool = True) -> dict[str, Any]:
    await news_repository.set_pinned(url_hash, pinned)
    return {"url_hash": url_hash, "pinned": pinned}


@router.get("/sources", summary="数据源诊断(逐源真实小抓取:热榜/RSS/SearXNG 可用性+延迟)")
async def diagnose_sources() -> dict[str, Any]:
    def _run() -> list[dict[str, Any]]:
        from src.engines.news_collect_engine import NewsCollectEngine
        return NewsCollectEngine.diagnose()   # staticmethod 组合,无需实例/load
    items = await run_in_threadpool(_run)
    return {"items": items, "ok": sum(1 for x in items if x["ok"]), "total": len(items)}


@router.post("/collect", summary="立即采集刷新资讯池(较慢,约 2–3 分钟)")
async def collect() -> dict[str, Any]:
    def _run() -> dict[str, Any]:
        from src.engines import NewsCollectEngine
        with NewsCollectEngine() as eng:      # infer 内部会 upsert 落库 news_items
            return eng.infer()
    res = await run_in_threadpool(_run)
    items = res.get("items") or []
    dom, itl = _split(items)
    return {"total": len(items), "domestic": len(dom), "overseas": len(itl), "stats": res.get("stats") or {}}
