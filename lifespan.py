"""应用生命周期：日志、数据库初始化与收尾。"""

from __future__ import annotations

import asyncio
import logging
import os
import subprocess
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import TYPE_CHECKING, AsyncGenerator

from src.common import logger
from src.common import get_config
from src.datastore import get_db_manager, init_db_manager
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


def _unload_ollama_models(cfg: dict) -> None:
    """卸载 Ollama 当前挂载的所有模型，释放 GPU 显存。

    在服务启动时调用，确保 Demucs / WhisperX 等重型推理引擎上卡前
    Ollama 不占用显存。如果 Ollama 未运行或无挂载模型则静默跳过。
    """
    try:
        import httpx
        host = (cfg.get("ollama") or {}).get("host", "http://localhost:11434")
        resp = httpx.get(f"{host}/api/ps", timeout=3.0)
        if resp.status_code != 200:
            return
        models: list[dict] = resp.json().get("models") or []
        if not models:
            return
        for m in models:
            name = m.get("name") or m.get("model") or ""
            if not name:
                continue
            httpx.post(
                f"{host}/api/generate",
                json={"model": name, "keep_alive": 0},
                timeout=15.0,
            )
            logger.info(
                "Ollama 模型已卸载 model=%s", name,
                layer="INTERACTION", component="Web",
            )
    except Exception as exc:
        logger.debug(
            "Ollama 模型卸载跳过（未运行或无挂载）err=%s", exc,
            layer="INTERACTION", component="Web",
        )


def _start_bgutil_server(cfg: dict) -> "subprocess.Popen | None":
    """启动 bgutil POT 服务（services/bgutil-server/server/build/main.js）。"""
    yt_cfg = cfg.get("youtube_ingest") or {}
    js_node = (yt_cfg.get("js_runtime_node") or "").strip()
    if not js_node:
        return None
    script = Path("services/bgutil-server/server/build/main.js").resolve()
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

    # 应用 DB 配置覆盖层(设置界面写入的 system_config)→ 内存 config,后续 get_config() 读到的即覆盖值
    try:
        from src.common.config import apply_overrides
        from src.datastore import config_repository
        _ov = await config_repository.get_all()
        if _ov:
            apply_overrides(_ov)
            logger.info("已应用系统配置覆盖 %d 项(来自 system_config 表)", len(_ov),
                        layer="DATASTORE", component="SysConfig")
    except Exception as _exc:  # noqa: BLE001
        logger.warning("加载系统配置覆盖失败(用文件默认)err=%s", _exc, layer="DATASTORE", component="SysConfig")

    # YouTube 数据源 token 迁到独立文件后,清理 platform_connections 里遗留的 youtube 行
    # (否则会作为「发布目标」候选冒出来)。幂等:先确保 token 落文件再删库行。
    try:
        from src.datastore import youtube_token
        _purged = await youtube_token.purge_legacy()
        if _purged:
            logger.info(
                "已清理遗留 youtube 连接记录 count=%s(YouTube 为数据源,不入发布账号表)", _purged,
                layer="DATASTORE", component="YouTubeToken",
            )
    except Exception as _exc:  # noqa: BLE001
        logger.warning("清理遗留 youtube 连接记录失败（不影响启动）err=%s", _exc,
                       layer="DATASTORE", component="YouTubeToken")

    # 存量 B站账号昵称回填（用库内已存 cookie，无需重新登录；后台执行不阻塞启动）
    try:
        from src.web.routes.auth_import import backfill_bilibili_nicknames
        asyncio.create_task(backfill_bilibili_nicknames(), name="backfill_bili_nicknames")
    except Exception as _exc:  # noqa: BLE001
        logger.warning("B站昵称回填启动失败（不影响启动）err=%s", _exc,
                       layer="INTERACTION", component="AuthImport")

    # 发布引擎账号同步（引擎未就绪时静默跳过）——后台执行,因引擎可能稍晚于主服务起来
    async def _sync_engine_later() -> None:
        await asyncio.sleep(8)   # 给引擎子进程启动+登录态加载留点时间
        try:
            from src.publishers.publishers.engine import sync_engine_accounts
            await sync_engine_accounts()
        except Exception as _exc:  # noqa: BLE001
            logger.warning(
                "引擎账号同步失败（不影响启动）err=%s", _exc,
                layer="PLATFORM", component="EnginePublisher",
            )
    asyncio.create_task(_sync_engine_later(), name="sync_engine_accounts")

    # B站章节/字幕后台提交已迁至发布引擎（引擎内轮询审核），主项目不再恢复 pending 任务

    _unload_ollama_models(cfg)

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

    # 新闻日报自动排产:每 interval(默认 24h)激活一次 → LoadScheduler 排产拿空闲启动时刻 → 到点入队出刊
    nd_cfg = cfg.get("news_digest") or {}
    digest_auto = bool(nd_cfg.get("auto_schedule", True))
    digest_interval = max(3600, int(nd_cfg.get("scheduler_interval_sec", 86400) or 86400))
    digest_est_min = float(nd_cfg.get("est_duration_min", 20) or 20)
    _digest_fire_tasks: set[asyncio.Task[None]] = set()

    async def _monitor_scheduler_loop() -> None:
        logger.info(
            "频道监控后台轮询已启动 tick=%ss",
            scheduler_tick_sec,
            layer="MONITOR",
            component="MonitorScheduler",
        )
        _last_cooldown_warn_at: float = 0.0
        _COOLDOWN_WARN_INTERVAL = 600.0  # 冷却警告最多每 10 分钟一次
        while True:
            try:
                result = await poll_due_channels_once(max_results=scheduler_max_results)
                due = int(result.get("channels_due") or 0)
                skipped = int(result.get("channels_skipped_cooldown") or 0)
                # 轮询结果（发现的新视频 / 失败频道）已由 poll_due_channels_once 聚合成一条日志；
                # 此处仅在「本轮无到期、却有冷却跳过」时给个低频提示。
                if due == 0 and skipped > 0:
                    _now = time.monotonic()
                    if _now - _last_cooldown_warn_at >= _COOLDOWN_WARN_INTERVAL:
                        _last_cooldown_warn_at = _now
                        logger.warning(
                            "频道监控跳过轮询（冷却中） skipped=%s total=%s",
                            skipped,
                            result.get("channels_total"),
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

    async def _fire_digest(delay: float) -> None:
        """排产敲定后延迟到空闲启动时刻,再走标准建任务流程出刊(当天已出则跳过,防重启重复)。"""
        try:
            if delay > 0:
                await asyncio.sleep(delay)
            from datetime import date

            from src.datastore import job_repository
            from src.pipeline import get_manager
            today = date.today().isoformat()   # 服务器本地(北京)日期
            vu = f"digest://{today}"
            existing = await job_repository.get_job_by_video_url(video_url=vu)
            if existing is not None and str(existing.get("status")) not in ("failed", "cancelled"):
                logger.info("今日日报已存在 job=%s status=%s,跳过", str(existing["job_id"])[:8],
                            existing.get("status"), layer="PIPELINE", component="DigestScheduler")
                return
            # 自动出刊的发布目标:读持久设置(前端「发布目标设置」写的);留空则仅出片
            from src.web.routes.digest import get_publish_targets
            targets = await get_publish_targets()
            pp = {"publish_to_platform": True, "publish_targets": targets} if targets else None
            mgr = get_manager()
            created = await mgr.create_job(video_url=vu, target_lang="zh",
                                           task_type="news_digest", priority=5, pipeline_params=pp)
            await mgr.start_pipeline(created["job_id"])
            logger.info("日报已按排产入队 job_id=%s date=%s", created["job_id"], today,
                        layer="PIPELINE", component="DigestScheduler")
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001
            logger.error("日报排产出刊失败 err=%s", exc, layer="PIPELINE", component="DigestScheduler")

    async def _digest_scheduler_loop() -> None:
        from fastapi.concurrency import run_in_threadpool

        from src.engines.load_scheduler_engine import LoadSchedulerEngine

        def _infer_slot() -> dict:   # 需 with 上下文(BaseModel);内部 asyncio.run 须在线程池跑
            with LoadSchedulerEngine() as sch:
                return sch.infer("news_digest", digest_est_min)

        logger.info("新闻日报自动排产已启动 interval=%ss est≈%smin", digest_interval, digest_est_min,
                    layer="PIPELINE", component="DigestScheduler")
        while True:
            try:
                slot = await run_in_threadpool(_infer_slot)
                delay = max(0.0, float(slot["start_ts"]) - time.time())
                logger.info("日报排产 → 启动 %s(预测占用%.0f%%,约%.0fmin 后)", slot["start_time"],
                            float(slot["window_occupancy"]) * 100, delay / 60,
                            layer="PIPELINE", component="DigestScheduler")
                t = asyncio.create_task(_fire_digest(delay), name="digest_fire")
                _digest_fire_tasks.add(t)
                t.add_done_callback(_digest_fire_tasks.discard)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001
                logger.error("日报排产异常 err=%s", exc, layer="PIPELINE", component="DigestScheduler")
            await asyncio.sleep(digest_interval)

    # 端口注册表:主服务入口固定(登记真实端口);子服务端口由调度器动态分配。
    # 必须在 start_subservices 前登记 main —— 前端 dev 启动时要注入主服务地址。
    from src.web import services_registry as reg
    _srv = cfg.get("server") or {}
    reg.register("main", port=int(_srv.get("port", 8000) or 8000))
    reg.register("bgutil", port=4416)   # bgutil 默认监听口,登记供 /api/services 查询

    _bgutil_proc = _start_bgutil_server(cfg)

    # services/ 下的伴随子服务(发布引擎 + 可选前端 dev)随主服务一起拉起
    from src.web.subservices import start_subservices, stop_subservices
    _subservice_procs = start_subservices(cfg)

    monitor_task = asyncio.create_task(_monitor_scheduler_loop(), name="monitor_scheduler")
    digest_task: asyncio.Task[None] | None = (
        asyncio.create_task(_digest_scheduler_loop(), name="digest_scheduler") if digest_auto else None
    )
    # 日志逐条即时入库(无定时刷写);绑定主循环让 worker 线程日志也能即时调度落库
    _db_handler = logger.get_db_handler()
    if _db_handler is not None:
        _db_handler.bind_loop(asyncio.get_running_loop())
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
    from src.common import get_app_version
    logger.info("web layer ready version=%s", get_app_version(),
                layer="INTERACTION", component="Web")
    try:
        yield
    finally:
        # 1. 取消所有后台任务（含 pipeline worker）
        monitor_task.cancel()
        if digest_task is not None:
            digest_task.cancel()
        for _ft in list(_digest_fire_tasks):
            _ft.cancel()
        from src.pipeline import get_manager as _get_pipeline_manager
        _pipeline_mgr = _get_pipeline_manager()
        if _pipeline_mgr._worker is not None and not _pipeline_mgr._worker.done():
            _pipeline_mgr._worker.cancel()

        # 2. 等待各任务退出
        for _t in [monitor_task, digest_task,
                   *list(_digest_fire_tasks), _pipeline_mgr._worker]:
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

        # 6. 停止外部子进程(bgutil + services/ 伴随子服务)
        if _bgutil_proc is not None and _bgutil_proc.poll() is None:
            _bgutil_proc.terminate()
        stop_subservices(_subservice_procs)

        # 7. 强制终止进程——DB 已关，daemon 线程（含 GPU 推理）随进程立即退出
        os._exit(0)
