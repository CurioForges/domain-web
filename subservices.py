"""伴随子服务进程编排：随主服务一起拉起 / 关闭 + 动态端口分配。

调度器(主服务=父进程)即信息共享中心:启动每个子服务前向 OS 要一个空闲端口,
经环境变量注入子进程,并登记到 services_registry。所有调用方从注册表取地址,
不手配、不冲突(彻底解决"5173 被遗留进程占用"那类问题)。

services/ 下的子服务(自有运行时/venv,与主服务网络通讯):
- publish-engine：浏览器自动化发布引擎(Python + 自有 venv);端口经 env PUBLISH_ENGINE_PORT 注入
- frontend：Web 前端 dev server(Vite);端口 VITE_PORT、后端地址 VITE_API_TARGET 经 env 注入
  (生产应 build 后静态托管,dev server 仅 [subservices].frontend_dev=true 时拉起)

设计原则:子服务挂了不拖垮主服务(只告警);路径/venv 缺失优雅跳过(submodule 未 init);
统一回收(返回 Popen 列表,lifespan 收尾逐个 terminate)。
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

from src.common import logger
from src.web import services_registry as reg

_ROOT = Path(__file__).resolve().parent.parent.parent   # 项目根


def _spawn(name: str, component: str, cmd: list[str], cwd: Path,
           port: int, env: dict | None = None) -> "subprocess.Popen | None":
    """拉起一个子服务进程;路径缺失/启动失败都只告警不抛。端口已由调度器分配。"""
    if not cwd.exists():
        logger.warning(
            "%s 目录不存在,跳过启动(submodule 未 init?) path=%s", name, cwd,
            layer="PIPELINE", component=component,
        )
        return None
    proc_env = {**os.environ, **(env or {})}
    try:
        proc = subprocess.Popen(
            cmd, cwd=str(cwd), env=proc_env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        logger.info(
            "%s 已启动 pid=%s port=%s", name, proc.pid, port,
            layer="PIPELINE", component=component,
        )
        return proc
    except Exception as exc:  # noqa: BLE001
        logger.warning(
            "%s 启动失败(不影响主服务) err=%s", name, exc,
            layer="PIPELINE", component=component,
        )
        return None


def start_subservices(cfg: dict) -> list["subprocess.Popen"]:
    """按配置拉起 services/ 下的伴随子服务,返回需收尾回收的进程列表。

    端口由调度器动态分配并登记进 services_registry,调用方从注册表取地址。
    """
    procs: list[subprocess.Popen] = []
    sub_cfg = cfg.get("subservices") or {}

    # 发布引擎(默认开):自有 .venv,端口动态分配经 env 注入(engine config.py 读 PUBLISH_ENGINE_PORT)
    if sub_cfg.get("publish_engine", True):
        eng = _ROOT / "services" / "publish-engine"
        py = eng / ".venv" / "bin" / "python"
        if not py.exists():
            logger.warning(
                "发布引擎 .venv 缺失,跳过(先在 services/publish-engine 跑 uv sync) path=%s", py,
                layer="PIPELINE", component="PublishEngine",
            )
        else:
            port = reg.register("publish_engine")
            p = _spawn("发布引擎", "PublishEngine", [str(py), "run.py"], eng, port,
                       env={"PUBLISH_ENGINE_PORT": str(port),
                            # 引擎登录成功后回推此地址,通知主服务同步账号(事件驱动,免轮询)
                            "MAIN_BASE": reg.url_of("main") or "http://127.0.0.1:8000"})
            if p:
                procs.append(p)

    # 前端 dev server(默认关):端口 + 后端地址都经 env 注入(vite.config.js 读)
    if sub_cfg.get("frontend_dev", False):
        fe = _ROOT / "services" / "frontend"
        port = reg.register("frontend")
        env = {
            "VITE_PORT": str(port),
            "VITE_API_TARGET": reg.url_of("main") or "http://127.0.0.1:8000",
        }
        eng_url = reg.url_of("publish_engine")
        if eng_url:
            env["VITE_ENGINE_TARGET"] = eng_url
        p = _spawn("前端 dev", "Frontend", ["npm", "run", "dev"], fe, port, env=env)
        if p:
            procs.append(p)
            # 前端是给人访问的入口,日志里打条可点击的链接(vite 监听 0.0.0.0,用 localhost 访问)
            logger.info(
                "🌐 开发前端已就绪 → http://localhost:%s", port,
                layer="INTERACTION", component="Frontend",
            )

    return procs


def stop_subservices(procs: list["subprocess.Popen"]) -> None:
    """收尾:终止所有子服务进程(已退出的跳过)。"""
    for p in procs:
        if p.poll() is None:
            p.terminate()
