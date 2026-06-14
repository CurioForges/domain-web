"""进程内服务端口注册表 —— 调度器(主服务=父进程)即信息共享中心。

主服务启动子服务时为其分配端口(动态空闲口或固定口)、注入 env、登记到此表。
- 进程内调用方(monitor / yt-dlp 配置构造 / 将来的 engine client):直接 url_of()。
- 跨进程调用方(前端 dev / 外部):spawn 时经 env 注入,或运行时查 GET /api/services。

为什么够用、不需要 Consul/etcd:这些子服务的唯一父进程和调用方都是主服务,
它天然持有完整端口表;唯一必须固定的是主服务对外入口(否则外部找不到注册中心)。
"""

from __future__ import annotations

import socket

# name -> {"host", "port", "dynamic"};模块级单例,随主服务进程存活
_registry: dict[str, dict] = {}


def free_port() -> int:
    """向 OS 要一个当前空闲的端口(bind 0 由内核分配后立即释放)。

    分配到使用之间有极小竞态窗口,但子服务紧接着就 bind,实际可忽略 ——
    远好于固定端口被遗留进程占用(我们刚踩过 5173 被旧 vite 占 5 小时)。
    """
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def register(name: str, *, port: int | None = None, host: str = "127.0.0.1") -> int:
    """登记一个服务。port=None → 动态分配一个空闲口;否则用固定口。返回实际端口。"""
    dynamic = port is None
    if dynamic:
        port = free_port()
    _registry[name] = {"host": host, "port": int(port), "dynamic": dynamic}
    return port


def port_of(name: str) -> int | None:
    e = _registry.get(name)
    return e["port"] if e else None


def url_of(name: str, *, scheme: str = "http") -> str | None:
    e = _registry.get(name)
    return f"{scheme}://{e['host']}:{e['port']}" if e else None


def as_dict() -> dict[str, dict]:
    """全量快照(供 /api/services 通报)。"""
    return {k: dict(v) for k, v in _registry.items()}
