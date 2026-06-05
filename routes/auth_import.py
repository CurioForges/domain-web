"""通用 cookie 导入接口：由客户端本地登录脚本调用，将已捕获的 cookies 写入数据库。"""

from __future__ import annotations

import asyncio
import json
import os
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from src.common import logger
from src.datastore import connection_repository

_CMD = "/mnt/c/Windows/System32/cmd.exe"
_PLATFORM_DOMAINS: dict[str, str] = {
    "douyin": "douyin.com",
    "kuaishou": "kuaishou.com",
    "bilibili": "bilibili.com",
}

router = APIRouter(prefix="/api/auth", tags=["auth"])

_PLATFORM_TOKEN_KEYS: dict[str, list[str]] = {
    "douyin": ["sessionid", "sessionid_ss", "sid_guard", "sid_tt", "ttwid"],
    "kuaishou": ["kuaishou.web.cp.api_st", "kuaishou.sid", "passToken"],
    "bilibili": ["SESSDATA", "bili_jct", "DedeUserID"],
    "youtube": ["access_token"],
}

_PLATFORM_UID_KEYS: dict[str, list[str]] = {
    "douyin": ["uid_tt", "uid_tt_ss"],
    "kuaishou": ["userId", "open_id"],
    "bilibili": ["DedeUserID"],
    "youtube": [],
}


class ImportCookiesRequest(BaseModel):
    platform: str
    cookies: dict[str, str]
    user_id: str = ""


async def _fetch_bilibili_uname(cookies: dict[str, str]) -> str | None:
    """用已登录 cookie 调 B站 nav 接口取昵称（uname）；失败返回 None，不阻断导入。"""
    try:
        import httpx
        cookie_header = "; ".join(f"{k}={v}" for k, v in cookies.items() if v)
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                "https://api.bilibili.com/x/web-interface/nav",
                headers={"Cookie": cookie_header, "User-Agent": "Mozilla/5.0"},
            )
        data = resp.json()
        if data.get("code") == 0:
            return ((data.get("data") or {}).get("uname") or "").strip() or None
    except Exception:  # noqa: BLE001
        pass
    return None


async def backfill_bilibili_nicknames() -> int:
    """为已存在但缺昵称的 B站账号回填 nickname（用库内已存 cookie，无需重新登录）。返回回填条数。"""
    try:
        rows = await connection_repository.list_all()
    except Exception:  # noqa: BLE001
        return 0
    n = 0
    for r in rows:
        if r.provider != "bilibili" or (r.nickname and str(r.nickname).strip()):
            continue
        try:
            cookies = json.loads(r.refresh_token) if r.refresh_token else {}
        except Exception:  # noqa: BLE001
            cookies = {}
        if not isinstance(cookies, dict) or not cookies:
            continue
        uname = await _fetch_bilibili_uname(cookies)
        if uname:
            await connection_repository.update_nickname(r.data_id, uname)
            n += 1
    if n:
        logger.info("[AuthImport] B站昵称回填完成 count=%d", n,
                    layer="INTERACTION", component="AuthImport")
    return n


async def store_platform_cookies(
    platform: str,
    cookies: dict[str, str],
    user_id: str = "",
) -> dict:
    """将平台 cookies 写入数据库。供路由层和 Playwright 会话成功回调复用。"""
    token_keys = _PLATFORM_TOKEN_KEYS.get(platform)
    if token_keys is None:
        raise ValueError(f"不支持的平台: {platform}")

    access_token = next((cookies[k] for k in token_keys if cookies.get(k)), None)
    if not access_token:
        raise ValueError(f"cookies 中未找到有效 token（期望字段之一: {token_keys}）")

    uid_keys = _PLATFORM_UID_KEYS.get(platform, [])
    if not user_id:
        for k in uid_keys:
            if cookies.get(k):
                user_id = cookies[k]
                break

    if uid_keys and not user_id:
        raise ValueError(f"{platform} cookies 中未找到 uid（期望字段之一: {uid_keys}），登录可能未成功")

    display_name = f"uid:{user_id}" if user_id else platform
    # 真实昵称单独存（不混入 display_name，后者是发布流程的匹配键）
    nickname = await _fetch_bilibili_uname(cookies) if platform == "bilibili" else None
    await connection_repository.upsert_connection(
        provider=platform,
        display_name=display_name,
        nickname=nickname,
        access_token=access_token,
        refresh_token=json.dumps(cookies, ensure_ascii=False),
        token_expires_at=None,
        updated_at=datetime.now(timezone.utc),
        match_display_name=display_name if user_id else None,
    )
    logger.info(
        "[AuthImport] %s 登录凭据已写入数据库 uid=%s nickname=%s",
        platform, user_id or "unknown", nickname or "-",
        layer="INTERACTION", component="AuthImport",
    )
    return {"status": "ok", "platform": platform, "uid": user_id or None}


class SyncBrowserCookiesRequest(BaseModel):
    platform: str
    browser: str = "firefox"


@router.post("/sync-browser-cookies", summary="从宿主机浏览器自动同步 cookies")
async def sync_browser_cookies(req: SyncBrowserCookiesRequest) -> dict:
    platform = req.platform.lower()
    browser = req.browser.lower()

    if platform not in _PLATFORM_DOMAINS:
        raise HTTPException(status_code=400, detail=f"不支持的平台: {platform}（支持: {list(_PLATFORM_DOMAINS)}）")
    if not os.path.exists(_CMD):
        raise HTTPException(status_code=500, detail="未检测到 Windows cmd.exe，请确认在 WSL2 下运行")

    # 获取 Windows %TEMP% 路径并转换为 WSL 路径
    proc = await asyncio.create_subprocess_exec(
        _CMD, "/c", "echo %TEMP%",
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )
    stdout, _ = await proc.communicate()
    win_temp = stdout.decode().strip().rstrip("\r\n")

    wslpath_proc = await asyncio.create_subprocess_exec(
        "wslpath", win_temp,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )
    wslpath_out, _ = await wslpath_proc.communicate()
    wsl_temp = wslpath_out.decode().strip()

    cookie_filename = "gcp_sync_cookies_tmp.txt"
    wsl_cookie_file = f"{wsl_temp}/{cookie_filename}"

    try:
        logger.info("[SyncBrowser] 启动 yt-dlp platform=%s browser=%s", platform, browser,
                    layer="INTERACTION", component="AuthImport")
        ytdlp_proc = await asyncio.create_subprocess_exec(
            _CMD, "/c",
            f"cd /d %TEMP% && yt-dlp --cookies-from-browser {browser} --cookies {cookie_filename}"
            f" --flat-playlist --playlist-end 1 --skip-download https://www.youtube.com/",
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )
        _, ytdlp_stderr = await asyncio.wait_for(ytdlp_proc.communicate(), timeout=90)

        if not os.path.exists(wsl_cookie_file):
            detail = ytdlp_stderr.decode(errors="replace")[-600:]
            raise HTTPException(status_code=502, detail=f"yt-dlp 未生成 cookie 文件: {detail}")

        domain_filter = _PLATFORM_DOMAINS[platform]
        cookies: dict[str, str] = {}
        with open(wsl_cookie_file, encoding="utf-8", errors="ignore") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                parts = line.split("\t")
                if len(parts) < 7:
                    continue
                c_domain, _sub, _path, _secure, _expires, c_name, c_value = parts[:7]
                if domain_filter in c_domain:
                    cookies[c_name] = c_value

        if not cookies:
            raise HTTPException(
                status_code=404,
                detail=f"未找到 {platform} 的 cookies，请先在 {browser} 里登录",
            )

        logger.info("[SyncBrowser] 提取到 %d 个 cookies platform=%s", len(cookies), platform,
                    layer="INTERACTION", component="AuthImport")
        try:
            return await store_platform_cookies(platform, cookies)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e)) from e

    except asyncio.TimeoutError as exc:
        raise HTTPException(status_code=504, detail="yt-dlp 执行超时（>90s）") from exc
    finally:
        if os.path.exists(wsl_cookie_file):
            os.unlink(wsl_cookie_file)


@router.post("/import-cookies", summary="导入客户端登录 cookies")
async def import_cookies(req: ImportCookiesRequest) -> dict:
    try:
        return await store_platform_cookies(
            platform=req.platform.lower(),
            cookies=req.cookies,
            user_id=req.user_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
