"""web 域服务端半 —— 通用端点:路由从声明推导,不写死业务 API。

四类端点(BFF 三形状 + 观测页):
  POST /api/command/{topic}   通用命令:topic 必须是 web 域 PUBLISHES(白名单即契约),
                              载荷经声明 schema 强校验,持久投递(用户操作崩溃不丢)
  GET  /api/store/{table}     通用查询:等值过滤只接受声明过的可滤列(索引列/kind/id),
                              注入面为零;limit/order 白名单同理
  GET  /api/stream            SSE:总线消息 + 存储写事件(观测页与未来业务页共用)
  GET  /api/snapshot          拓扑 + 存储 + 账本快照
  GET  /                      前端(React 构建产物,SPA 兜底;未构建时提示构建方法)

真 HTTP 工作(仅限外部协议流,非数据通道)已补:
  GET  /api/auth/youtube/{authorize,callback}  数据源 OAuth 浏览器重定向流
  GET  /api/jobs/{job_id}/cover?ratio=16:9     产物封面只读文件面(前端缩略图/结果弹窗;
                                               ratio 白名单四比例,不裸挂 data/jobs)
  GET  /api/jobs/{job_id}/result               任务产出结果 JSON(结果弹窗:标题/简介/
                                               标签/章节/时长/封面比例清单;不回盘上路径)
  (路径与旧系统一致——回调地址注册的是"域名+路径",切流后域名指向新系统即生效,
   Google 控制台零改动;协议逻辑全在 platform_adapters 协议件,此处只是 HTTP 壳)
前端数据/操作一律四形状:命令/查询/SSE/快照——凭据状态等"业务查询"不开专用端点,
由拥有域镜像进台账走通用查询(纯总线纪律,无 HTTP 兜底)。
"""

from __future__ import annotations

import asyncio
import re
import json
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import (FileResponse, HTMLResponse, JSONResponse,
                               RedirectResponse, StreamingResponse)

from atelier_core.core import logger
from atelier_core.core import Bus, BusError, Window
from atelier_core.core.contracts import SECRET_PLACEHOLDER
from atelier_core.core.storage import StorageHub, StoreError
from ...platform_adapters import youtube_token

_SSE_CLOSE = object()    # SSE 停机哨兵(身份比较,不会与任何业务记录撞车)
from ...platform_adapters.oauth_state import create_signed_state, verify_signed_state
from ...platform_adapters.youtube.oauth import (
    build_youtube_authorization_url,
    exchange_youtube_code,
    youtube_oauth_settings,
)


@lru_cache(maxsize=1)
def _app_version() -> str:
    """项目版本 —— 读 pyproject.toml [project].version(进程内缓存;随发布重启刷新)。"""
    import tomllib
    try:
        with open("pyproject.toml", "rb") as fh:
            return str(tomllib.load(fh).get("project", {}).get("version", "") or "")
    except Exception:  # noqa: BLE001
        return ""


def build_web_app(bus: Bus, store: StorageHub, web_win: Window, dist_dir: str | None = None) -> FastAPI:
    """组装点调用:把总线/存储/本域窗口注入,返回可挂载的 FastAPI 应用。"""
    clients: set[asyncio.Queue] = set()

    # 域类型标注(拓扑视图用):运行期不变,启动时算一次。remote=config 声明的外部实现,
    # process/local=build.py KIND。远程域可能无 src header(纯外部)→ 也补进映射。
    from atelier_core.boot.composition import domain_kind
    from atelier_core.core.config import load as _load_cfg
    from atelier_core.core.registry import discover_headers as _disc_headers
    _remote_domains = set(_load_cfg().gateway.remote_domains)
    _headers = _disc_headers()
    _domain_kinds = {d: ("remote" if d in _remote_domains else domain_kind(d))
                     for d in _headers}
    for _d in _remote_domains:
        _domain_kinds.setdefault(_d, "remote")
    # 通用产物文件面白名单:域 header 声明 ARTIFACTS=(子目录,...) 才暴露其运行期文件。
    # 子目录白名单是安全闸——只放该域自认可公开的产物(如 publishers 只暴露 runtime 登录帧,
    # 绝不含 profiles 会话凭证)。约定域数据目录 data/<domain>。
    _artifact_dirs = {d: {s for s in (getattr(hd, "ARTIFACTS", ()) or ())}
                      for d, hd in _headers.items() if getattr(hd, "ARTIFACTS", None)}

    @asynccontextmanager
    async def _lifespan(_app):
        # 日志订阅流 → SSE 扇出(实时日志页的粮;uvicorn 驱动生命周期)
        log_q = logger.subscribe()

        async def pump() -> None:
            while True:
                rec = await log_q.get()
                _fanout({"_log": True, **rec})
        t = asyncio.create_task(pump(), name="web_log_pump")
        try:
            yield
        finally:
            t.cancel()
            await asyncio.gather(t, return_exceptions=True)
            logger.unsubscribe(log_q)

    app = FastAPI(title="src web", lifespan=_lifespan)

    def _fanout(record: dict) -> None:
        for q in list(clients):
            try:
                q.put_nowait(record)
            except asyncio.QueueFull:
                pass                    # 慢客户端丢帧,不影响总线/存储
    bus.add_observer(_fanout)
    store.add_observer(lambda r: _fanout({"_store_op": True, **r}))

    # ── YouTube 数据源 OAuth(旧 routes/youtube_oauth.py 语义移植)──────────────

    def _state_secret() -> str | None:
        import os
        return (os.environ.get("APP_OAUTH_STATE_SECRET") or "").strip() or None

    @app.get("/api/auth/youtube/authorize")
    async def youtube_authorize():
        sec = _state_secret()
        if not sec:
            return JSONResponse({"error": "缺少 APP_OAUTH_STATE_SECRET(写入 .env)"},
                                status_code=503)
        st = youtube_oauth_settings()
        if not st["client_id"] or not st["redirect_uri"]:
            return JSONResponse({"error": "缺少 YOUTUBE_CLIENT_ID 或 YOUTUBE_REDIRECT_URI"},
                                status_code=503)
        url = build_youtube_authorization_url(
            client_id=st["client_id"], redirect_uri=st["redirect_uri"],
            scopes=st["scopes"], state=create_signed_state(sec))
        logger.info("YouTube OAuth → Google", layer="WEB", component="YouTubeOAuth")
        return RedirectResponse(url, status_code=302)

    @app.get("/api/auth/youtube/callback")
    async def youtube_callback(code: str | None = None, state: str | None = None,
                               error: str | None = None):
        if error:
            logger.warning("YouTube OAuth error=%s", error,
                           layer="WEB", component="YouTubeOAuth")
            return HTMLResponse(
                f"<html><body><p>授权失败:<code>{error}</code></p></body></html>",
                status_code=400)
        if not code or not state:
            return JSONResponse({"error": "缺少 code 或 state"}, status_code=400)
        sec = _state_secret()
        if not sec or not verify_signed_state(sec, state):
            return JSONResponse({"error": "无效或已过期的 state"}, status_code=400)
        try:
            tok = await exchange_youtube_code(code, youtube_oauth_settings())
        except Exception as e:  # noqa: BLE001
            logger.error("YouTube token 交换失败 err=%s", e,
                         layer="WEB", component="YouTubeOAuth")
            return JSONResponse({"error": f"token 交换失败: {e}"}, status_code=502)

        from datetime import datetime, timedelta, timezone
        expires_in = int(tok.get("expires_in") or 0)
        await youtube_token.save(
            access_token=tok.get("access_token") or "",
            refresh_token=tok.get("refresh_token"),
            token_expires_at=(datetime.now(timezone.utc) + timedelta(seconds=expires_in))
            if expires_in > 0 else None)
        logger.info("YouTube OAuth 完成", layer="WEB", component="YouTubeOAuth")
        return HTMLResponse("<html><body><p>YouTube 已授权,可关闭此页。</p></body></html>")

    # (无 status 查询端点:数据源凭据状态由 platform_adapters 镜像进 connections
    #  台账,前端走通用查询——authorize/callback 是 OAuth 浏览器重定向协议流,
    #  非数据通道,是仅有的两个真 HTTP 工作)

    # ── 内核运维面(与 /api/snapshot 同类:总线自身的管理,非业务数据通道)────

    @app.post("/api/journal/{delivery_id}/replay")
    async def journal_replay(delivery_id: int) -> JSONResponse:
        """死信在线重放:重置 pending 并立即入队重投。"""
        ok = await bus.replay_dead(delivery_id)
        return JSONResponse({"ok": ok}, status_code=200 if ok else 404)

    @app.post("/api/journal/{delivery_id}/discard")
    async def journal_discard(delivery_id: int) -> JSONResponse:
        """死信销账:确认作废,置 done 交内务回收。"""
        if bus.journal is None:
            return JSONResponse({"ok": False, "error": "无账本"}, status_code=404)
        ok = await bus.journal.discard(delivery_id)
        return JSONResponse({"ok": ok}, status_code=200 if ok else 404)

    @app.get("/api/snapshot")
    async def snapshot() -> JSONResponse:
        snap = bus.snapshot()
        for _d, _info in snap.get("domains", {}).items():   # 标注域类型 local/process/remote
            _info["kind"] = _domain_kinds.get(_d, "local")
        snap["store"] = await store.snapshot()
        if bus.journal is not None:
            snap["dead_letters"] = await bus.journal.dead_letters(limit=20)
        snap["journal"] = (await bus.journal.counts()) if bus.journal else None
        # 可手动创建的任务类型 + 表单规格(管线自声明,前端纯渲染;注册表=白名单公开件)
        try:
            from ...scheduler import registry
            snap["task_types"] = registry.create_specs()
        except ImportError:
            # 变体未挂 scheduler(ModuleNotFoundError),或挂的是只声明表的 scheduler 桩
            # (无 registry 模块 → 普通 ImportError)→ 均无可建任务类型。
            snap["task_types"] = {}
        snap["version"] = _app_version()      # 项目版本(前端侧栏显示)
        # 前端排除页(域在但该变体不显):前端按域/管线能力自动显隐,此表再强制隐藏。
        # getattr 兜底:旧内核 WebCfg 无 hide_pages 字段时=不排除(全显),不崩。
        snap["hide_pages"] = list(getattr(_load_cfg().web, "hide_pages", ()))
        return JSONResponse(snap)

    @app.get("/api/stream")
    async def stream() -> StreamingResponse:
        async def gen():
            q: asyncio.Queue = asyncio.Queue(maxsize=256)
            clients.add(q)
            try:
                while True:
                    record = await q.get()
                    if record is _SSE_CLOSE:      # 停机哨兵:流自行收束,连接即刻排空
                        break
                    ev = ("log" if record.get("_log")
                          else "store" if record.get("_store_op") else "msg")
                    if ev == "msg":
                        record = {**record, "stats": bus.stats}
                    yield f"event: {ev}\ndata: {json.dumps(record, ensure_ascii=False)}\n\n"
            finally:
                clients.discard(q)
        return StreamingResponse(gen(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache"})

    def _close_streams() -> None:
        """停机第一刀:掐断全部 SSE 长连接(客户端按设计自动重连,无状态可丢)。
        组装点在通知 uvicorn 退出前调用——长连接不排空,优雅退出永远等不完。"""
        for q in list(clients):
            try:
                q.put_nowait(_SSE_CLOSE)
            except asyncio.QueueFull:     # 队列满也要送达哨兵:清一格再塞
                try:
                    q.get_nowait()
                    q.put_nowait(_SSE_CLOSE)
                except Exception:  # noqa: BLE001
                    pass
    app.state.close_streams = _close_streams

    # ── 通用命令端点(写:发布权白名单 + schema 强校验 + 持久投递)──────────────

    @app.post("/api/command/{topic:path}")
    async def command(topic: str, request: Request) -> JSONResponse:
        schema = bus.topic_schema(topic)
        if schema is None:
            return JSONResponse({"error": f"未声明的 topic '{topic}'"}, status_code=404)
        try:
            body = await request.json()
        except Exception:  # noqa: BLE001
            return JSONResponse({"error": "载荷必须是 JSON 对象"}, status_code=400)
        try:
            payload = schema.model_validate(body or {})
        except Exception as exc:  # noqa: BLE001 — pydantic 校验失败
            return JSONResponse({"error": f"载荷不符契约:{exc}"}, status_code=422)
        corr = request.headers.get("x-correlation-id") or None
        try:
            msg_id = await web_win.publish(topic, payload, correlation_id=corr)
        except BusError as exc:   # 越权:前端只能发 web 域声明过的命令
            return JSONResponse({"error": str(exc)}, status_code=403)
        return JSONResponse({"msg_id": msg_id})

    # ── 产物封面 + 结果(只读文件面,窄口)─────────────────────────────────────
    # 前端任务列表缩略图 + 结果弹窗用。刻意不裸挂整个 data/jobs(内含成片/字幕等
    # 大文件,无必要暴露);job_id 白名单字符 + resolve 前缀校验双保险防路径逃逸。

    jobs_root = Path("data/jobs").resolve()
    # 封面比例 → 盘上文件名(白名单:只这四个,杜绝任意文件读取)
    _COVER_FILES = {"16:9": "cover.jpg", "4:3": "cover_4_3.jpg",
                    "1:1": "cover_1_1.jpg", "3:4": "cover_3_4.jpg"}

    def _job_dir(job_id: str) -> Path | None:
        if not re.fullmatch(r"[0-9a-fA-F-]{8,64}", job_id):
            return None
        d = (jobs_root / job_id).resolve()
        return d if str(d).startswith(str(jobs_root)) else None

    @app.get("/api/jobs/{job_id}/cover")
    async def job_cover(job_id: str, ratio: str = "16:9"):
        d = _job_dir(job_id)
        fname = _COVER_FILES.get(ratio)
        if d is None or fname is None:
            return JSONResponse({"error": "非法 job_id 或比例"}, status_code=400)
        p = d / "final" / fname
        if not p.exists():
            return JSONResponse({"error": "无封面"}, status_code=404)
        return FileResponse(p, media_type="image/jpeg")

    @app.get("/api/jobs/{job_id}/result")
    async def job_result(job_id: str):
        """任务产出结果(结果弹窗用):从 pipeline_summary.json 取展示字段——
        标题/简介/标签/章节/时长/语言/来源 + 存在的封面比例与字幕轨清单。
        刻意不回传盘上绝对路径(只回"有没有"),文件本体走 cover/其它窄口。"""
        d = _job_dir(job_id)
        if d is None:
            return JSONResponse({"error": "非法 job_id"}, status_code=400)
        summary_path = d / "pipeline_summary.json"
        if not summary_path.exists():
            return JSONResponse({"error": "无结果(任务未产出 summary)"}, status_code=404)
        try:
            outputs = (json.loads(summary_path.read_text(encoding="utf-8"))
                       or {}).get("outputs") or {}
        except Exception:  # noqa: BLE001
            return JSONResponse({"error": "结果解析失败"}, status_code=500)
        covers = [r for r, fn in _COVER_FILES.items()
                  if (d / "final" / fn).exists()]
        subs = [k for k in ("target_subtitle", "source_subtitle",
                            "orig_target_subtitle", "orig_source_subtitle")
                if str(outputs.get(k) or "").strip()
                and Path(str(outputs[k])).exists()]
        return JSONResponse({
            "title": outputs.get("generated_title") or "",
            "short_title": outputs.get("generated_short_title") or "",
            "description": outputs.get("generated_description") or "",
            "tags": outputs.get("generated_tags") or [],
            "chapters": outputs.get("generated_chapters") or [],
            "duration_sec": outputs.get("video_duration_sec") or 0,
            "source_lang": outputs.get("source_lang") or "",
            "target_lang": outputs.get("target_lang") or "",
            "source_title": outputs.get("youtube_title") or "",
            "source_channel": outputs.get("youtube_channel") or "",
            "cover_ratios": covers,
            "subtitle_tracks": subs,
            "has_orig_video": bool(str(outputs.get("orig_video") or "").strip()),
        })

    # ── 通用产物文件面(读:域声明 ARTIFACTS 白名单 + 前缀校验防逃逸)──────────────
    # 任何域可经 header 的 ARTIFACTS 声明暴露其运行期产物文件(如 publishers 登录 live 帧);
    # web 不识业务、按声明伏服。子目录白名单杜绝越权读敏感目录;双前缀校验防路径逃逸。
    _data_root = Path("data").resolve()

    @app.get("/api/artifact/{domain}/{relpath:path}")
    async def domain_artifact(domain: str, relpath: str):
        allow = _artifact_dirs.get(domain)
        if not allow:
            return JSONResponse({"error": "该域未声明产物面"}, status_code=404)
        base = (_data_root / domain).resolve()
        p = (base / relpath).resolve()
        # resolve 后必须仍落在某个声明子目录内 —— 对 resolve 结果判定,杜绝
        # `runtime/../profiles/…` 这类首段合规但 `..` 逃进敏感目录的绕过。
        if not any(str(p).startswith(str((base / sub).resolve()) + "/") for sub in allow) \
                or not p.is_file():
            return JSONResponse({"error": "无此产物"}, status_code=404)
        return FileResponse(p, headers={"Cache-Control": "no-store"})

    # ── 通用查询端点(读:声明列白名单过滤)────────────────────────────────────

    @app.get("/api/store/{table}")
    async def store_query(table: str, request: Request) -> JSONResponse:
        info = store.table_info(table)
        if info is None:
            return JSONResponse({"error": f"未声明的表 '{table}'"}, status_code=404)
        params = dict(request.query_params)
        distinct = params.pop("distinct", None)
        if distinct is not None:                 # 取值集模式:?distinct=col → {"values":[...]}
            if params:                           # 显式拒绝组合(过滤后的取值集尚无用例,不预留)
                return JSONResponse(
                    {"error": "distinct 不与其他参数组合"}, status_code=400)
            try:
                values = await store.distinct(table, distinct)
            except StoreError as exc:
                return JSONResponse({"error": str(exc)}, status_code=400)
            return JSONResponse({"values": values})
        limit = min(int(params.pop("limit", 100) or 100), 1000)
        order = params.pop("order", None)
        order_by = None
        if order:
            col, _, direction = order.partition(":")
            if col not in info["filterable"] or direction not in ("", "asc", "desc"):
                return JSONResponse(
                    {"error": f"order 只接受可滤列 {info['filterable']}"}, status_code=400)
            order_by = f"{col} {direction.upper() or 'ASC'}"
        conds, args = [], []
        kind = None
        ops = {"_gte": ">=", "_lte": "<=", "_gt": ">", "_lt": "<"}
        for key, val in params.items():
            col, op = key, "="
            if key.endswith("_null") and key[:-5] in info["filterable"]:
                conds.append(f"{key[:-5]} IS {'' if val in ('1', 'true') else 'NOT '}NULL")
                continue
            for suffix, sql_op in ops.items():
                if key.endswith(suffix) and key[: -len(suffix)] in info["filterable"]:
                    col, op = key[: -len(suffix)], sql_op
                    break
            if col == "kind" and info["type"] == "envelope" and op == "=":
                kind = val
                continue
            if col not in info["filterable"]:
                return JSONResponse(
                    {"error": f"'{key}' 不可过滤(可滤列:{info['filterable']},"
                              f"范围后缀:_gte/_lte/_gt/_lt,多值:逗号分隔)"},
                    status_code=400)
            if op == "=" and "," in val:              # 多值 → IN(...)
                items = [v for v in val.split(",") if v]
                conds.append(f"{col} IN ({', '.join('?' * len(items))})")
                args.extend(items)
            else:
                conds.append(f"{col} {op} ?")
                args.append(val)
        try:
            rows = await store.read(table, kind=kind,
                                    where=" AND ".join(conds), params=tuple(args),
                                    order_by=order_by, limit=limit)
        except StoreError as exc:
            return JSONResponse({"error": str(exc)}, status_code=400)
        secret = store.secret_fields(table)   # 密钥脱敏:secret 字段明文绝不出服务端
        if secret:
            for r in rows:
                data = r.get("data")
                if isinstance(data, dict):
                    for f in secret:
                        if f in data:
                            data[f] = SECRET_PLACEHOLDER if data[f] else ""
        return JSONResponse({"rows": rows, "count": len(rows)})

    # 前端 dist 路径:变体经 [web] dist_dir 指定(前端各变体 in-repo);
    # 留空则回落域内 frontend/dist(单仓/全功能前端场景)
    dist = Path(dist_dir) if dist_dir else Path(__file__).resolve().parent.parent / "frontend" / "dist"
    if (dist / "index.html").exists():
        dist_root = dist.resolve()

        @app.get("/{path:path}", include_in_schema=False)
        async def spa(path: str):
            """SPA 兜底 + 缓存策略(单端口对外的全部前端出口):
              · /api/* 未匹配端点 → 显式 404 JSON(绝不吞成 200 HTML);
              · 内容哈希资产(assets/*,构建产物,新构建=新文件名)→ 永久缓存;
              · index.html → no-cache 每次 revalidate:HTML 永远最新,于是它引用
                的哈希 JS 也永远是最新的那份——根治"改了前端但浏览器还跑旧包"。"""
            if path.startswith("api/"):
                return JSONResponse({"error": f"未知端点 /{path}"}, status_code=404)
            if path:
                candidate = (dist / path).resolve()
                # 路径穿越防护:必须落在 dist 内(../ 逃逸一律拒绝)
                if candidate.is_file() and candidate.is_relative_to(dist_root):
                    headers = ({"Cache-Control": "public, max-age=31536000, immutable"}
                               if path.startswith("assets/") else {})
                    return FileResponse(candidate, headers=headers)
            return FileResponse(dist / "index.html",
                                headers={"Cache-Control": "no-cache"})
        logger.info("web 域就绪:前端(dist)+ 通用端点,单端口对外",
                    layer="WEB", component="WebService")
    else:

        @app.get("/", response_class=HTMLResponse, include_in_schema=False)
        async def index_fallback() -> str:
            return ("<pre>src 运行中,前端未构建。\n"
                    "构建:cd src/web/frontend && npm install && npm run build\n"
                    "排障:GET /api/snapshot(拓扑/存储/账本全量)</pre>")
        logger.info("web 域就绪:通用端点(前端未构建,/ 提示构建方法)",
                    layer="WEB", component="WebService")
    return app
