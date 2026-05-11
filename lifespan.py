"""应用生命周期：日志、数据库初始化与收尾。"""

from __future__ import annotations

import asyncio
import logging
import os
import subprocess
from contextlib import asynccontextmanager
from pathlib import Path
from typing import TYPE_CHECKING, AsyncGenerator

from src.common import logger
from src.common import get_config
from src.datastore import get_db_manager, init_db_manager
from src.pipeline.subtitle_sync import sync_pending_subtitles
from src.web.config_keys import resolve_api_keys
from src.web.monitor_service import poll_due_channels_once

if TYPE_CHECKING:
    from fastapi import FastAPI


def _bridge_fastapi_loggers_to_project_logger() -> None:
    """把 ASGI 服务栈常用 logger 接到项目 ``src`` 日志（Uvicorn / Starlette / FastAPI）。"""
    src_logger = logging.getLogger("src")
    target_names = (
        "uvicorn",
        "uvicorn.error",
        "uvicorn.access",
        "fastapi",
        "starlette",
    )
    for name in target_names:
        lg = logging.getLogger(name)
        lg.handlers = list(src_logger.handlers)
        lg.setLevel(src_logger.level)
        lg.propagate = False


def _start_bgutil_server(cfg: dict) -> "subprocess.Popen | None":
    """启动 bgutil POT 服务（tools/bgutil-server/server/build/main.js）。"""
    yt_cfg = cfg.get("youtube_ingest") or {}
    js_node = (yt_cfg.get("js_runtime_node") or "").strip()
    if not js_node:
        return None
    script = Path("tools/bgutil-server/server/build/main.js").resolve()
    if not script.exists():
        logger.warning(
            "bgutil server 脚本不存在，跳过启动 path=%s", script,
            layer="PIPELINE", component="BGUtil",
        )
        return None
    try:
        proc = subprocess.Popen(
            [js_node, str(script)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        logger.info(
            "bgutil POT 服务已启动 pid=%s port=4416", proc.pid,
            layer="PIPELINE", component="BGUtil",
        )
        return proc
    except Exception as exc:
        logger.warning(
            "bgutil POT 服务启动失败 err=%s", exc,
            layer="PIPELINE", component="BGUtil",
        )
        return None


@asynccontextmanager
async def lifespan(_app: "FastAPI") -> AsyncGenerator[None, None]:
    cfg = get_config()
    log_cfg = cfg.get("logger") or cfg.get("logging") or {}
    logger.setup(
        level=log_cfg.get("level", "INFO"),
        log_dir=log_cfg.get("log_dir", "logs"),
    )
    _bridge_fastapi_loggers_to_project_logger()

    db_cfg = cfg.get("database") or {}
    db = init_db_manager(
        backend=db_cfg.get("backend", "sqlite"),
        sqlite_path=db_cfg.get("sqlite_path", "gcp.db"),
    )
    await db.init_db()

    if not resolve_api_keys(cfg):
        logger.warning(
            "未配置 API Key（[api].api_keys 或 [server].api_key），受保护路由将全部 401",
            layer="INTERACTION",
            component="Web",
        )

    monitor_cfg = cfg.get("monitor") or {}
    scheduler_tick_sec = int(monitor_cfg.get("scheduler_tick_sec", 30) or 30)
    scheduler_tick_sec = max(10, scheduler_tick_sec)
    scheduler_max_results = int(monitor_cfg.get("poll_max_results", 10) or 10)
    scheduler_max_results = max(1, min(50, scheduler_max_results))
    force_poll_on_startup = bool(monitor_cfg.get("force_poll_on_startup", False))

    async def _monitor_scheduler_loop() -> None:
        logger.info(
            "频道监控后台轮询已启动 tick=%ss",
            scheduler_tick_sec,
            layer="MONITOR",
            component="MonitorScheduler",
        )
        while True:
            try:
                result = await poll_due_channels_once(max_results=scheduler_max_results)
                due = int(result.get("channels_due") or 0)
                if due > 0:
                    logger.debug(
                        "频道监控后台轮询完成 due=%s polled=%s failed=%s inserted=%s updated=%s",
                        due,
                        result.get("channels_polled"),
                        result.get("channels_failed"),
                        result.get("inserted"),
                        result.get("updated"),
                        layer="MONITOR",
                        component="MonitorScheduler",
                    )
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001
                logger.error(
                    "频道监控后台轮询异常 err=%s",
                    exc,
                    layer="MONITOR",
                    component="MonitorScheduler",
                )
            await asyncio.sleep(scheduler_tick_sec)

    subtitle_tick_sec = int(monitor_cfg.get("subtitle_sync_tick_sec", 600) or 600)
    subtitle_tick_sec = max(120, subtitle_tick_sec)

    async def _subtitle_sync_loop() -> None:
        logger.info(
            "字幕补传后台任务已启动 tick=%ss",
            subtitle_tick_sec,
            layer="PLATFORM",
            component="SubtitleSync",
        )
        while True:
            await asyncio.sleep(subtitle_tick_sec)
            try:
                result = await sync_pending_subtitles()
                if result.get("checked", 0) > 0:
                    logger.info(
                        "字幕补传轮询完成 checked=%s uploaded=%s failed=%s skipped=%s",
                        result.get("checked"),
                        result.get("uploaded"),
                        result.get("failed"),
                        result.get("skipped"),
                        layer="PLATFORM",
                        component="SubtitleSync",
                    )
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001
                logger.error(
                    "字幕补传轮询异常 err=%s",
                    exc,
                    layer="PLATFORM",
                    component="SubtitleSync",
                )

    _bgutil_proc = _start_bgutil_server(cfg)

    monitor_task = asyncio.create_task(_monitor_scheduler_loop(), name="monitor_scheduler")
    subtitle_task = asyncio.create_task(_subtitle_sync_loop(), name="subtitle_sync")
    db_flush_task: asyncio.Task[None] | None = None
    _db_handler = logger.get_db_handler()
    if _db_handler is not None:
        db_flush_task = asyncio.create_task(
            _db_handler.start_periodic_flush(), name="db_log_flush"
        )
    if force_poll_on_startup:
        try:
            startup_result = await poll_due_channels_once(
                max_results=scheduler_max_results,
                force_all=True,
            )
            logger.info(
                "启动即轮询完成 force_poll_on_startup=true total=%s polled=%s failed=%s inserted=%s updated=%s",
                startup_result.get("channels_total"),
                startup_result.get("channels_polled"),
                startup_result.get("channels_failed"),
                startup_result.get("inserted"),
                startup_result.get("updated"),
                layer="MONITOR",
                component="MonitorScheduler",
            )
        except Exception as exc:  # noqa: BLE001
            logger.error(
                "启动即轮询异常 force_poll_on_startup=true err=%s",
                exc,
                layer="MONITOR",
                component="MonitorScheduler",
            )
    startup_check_cfg = cfg.get("startup_check") or {}
    startup_check_enabled = bool(startup_check_cfg.get("enabled", True))
    startup_check_mode = str(startup_check_cfg.get("mode", "quick") or "quick")
    from src.web.startup_check import run_startup_check_async
    run_startup_check_async(enabled=startup_check_enabled, mode=startup_check_mode)
    try:
        import tomllib
        _pyproject = Path(__file__).parent.parent.parent / "pyproject.toml"
        _ver = tomllib.loads(_pyproject.read_text())["project"]["version"]
    except Exception:
        _ver = "unknown"
    logger.info("web layer ready version=%s", _ver, layer="INTERACTION", component="Web")
    try:
        yield
    finally:
        # 1. 取消所有后台任务（含 pipeline worker）
        monitor_task.cancel()
        subtitle_task.cancel()
        if db_flush_task is not None:
            db_flush_task.cancel()
        from src.pipeline import get_manager as _get_pipeline_manager
        _pipeline_mgr = _get_pipeline_manager()
        if _pipeline_mgr._worker is not None and not _pipeline_mgr._worker.done():
            _pipeline_mgr._worker.cancel()

        # 2. 等待各任务退出
        for _t in [monitor_task, subtitle_task, db_flush_task, _pipeline_mgr._worker]:
            if _t is None:
                continue
            try:
                await _t
            except (asyncio.CancelledError, Exception):
                pass

        # 3. 停止 Rich / 恢复终端（在写最后一条日志之前）
        logger.shutdown_console()

        # 4. 写最终日志 + flush DB buffer（DB 还没关）
        logger.info("web layer shutdown", layer="INTERACTION", component="Web")
        if _db_handler is not None:
            try:
                await _db_handler._flush()
            except Exception:
                pass

        # 5. 关闭 DB 连接
        mgr = get_db_manager()
        if mgr:
            await mgr.close()

        # 6. 停止外部子进程
        if _bgutil_proc is not None and _bgutil_proc.poll() is None:
            _bgutil_proc.terminate()

        # 7. 强制终止进程——DB 已关，daemon 线程（含 GPU 推理）随进程立即退出
        os._exit(0)
