"""系统配置接口:config.toml 默认值 + DB 覆盖层,供前端「系统设置」页读写。

启动级段(server/database/api/logger/subservices)只认文件不可在线改(自举参数,改了也须重启);
其余段可在线编辑:保存 → SystemConfig 表 + 立即应用到内存(读 get_config() 的路径即刻生效,
启动时闭包捕获的参数[如 monitor tick]重启后生效)。删除覆盖 = 恢复文件默认。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from src.common.config import apply_overrides, get_config, get_file_config
from src.datastore import config_repository

router = APIRouter(prefix="/api/v1/config", tags=["config"])

# 可在线编辑的段(其余为启动级,只认 config.toml)
_EDITABLE = ("monitor", "models", "huggingface", "youtube_ingest", "ollama",
             "pipeline", "startup_check", "bilibili", "news_digest")

# 段展示名
_SECTION_LABEL = {
    "monitor": "频道监控", "models": "模型目录", "huggingface": "HuggingFace",
    "youtube_ingest": "YouTube 拉取", "ollama": "Ollama", "pipeline": "管线",
    "startup_check": "启动自检", "bilibili": "B站", "news_digest": "新闻日报",
}


def _parse_field_docs() -> dict[str, str]:
    """从 config.toml 注释提取字段说明({"section.field": 说明})。

    规则:key 行的行尾 ``#`` 注释优先;否则取紧邻上方的连续注释行(合并)。
    这样 config.toml 既是 schema(字段+默认值)也是文档(注释=界面说明)——
    新字段带注释写进文件,设置页自动有可读说明,零前端改动。
    """
    import re
    docs: dict[str, str] = {}
    try:
        from src.common.config import _DEFAULT_CONFIG_PATH
        lines = _DEFAULT_CONFIG_PATH.read_text(encoding="utf-8").splitlines()
    except OSError:
        return docs
    sec = None
    pending: list[str] = []   # 紧邻上方的注释行缓冲
    for ln in lines:
        s = ln.strip()
        m = re.match(r"\[([^\]]+)\]", s)
        if m:
            sec, pending = m.group(1), []
            continue
        if s.startswith("#"):
            pending.append(s.lstrip("#").strip())
            continue
        km = re.match(r"([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)", s)
        if km and sec:
            rest = km.group(2)
            inline = rest.split("#", 1)[1].strip() if "#" in rest else ""
            desc = inline or " ".join(pending)
            if desc:
                docs[f"{sec}.{km.group(1)}"] = desc
            pending = []
        elif s:            # 多行值的续行等,打断前置注释归属
            pending = []
    return docs


def _type_of(v: Any) -> str:
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, int):
        return "int"
    if isinstance(v, float):
        return "float"
    if isinstance(v, list):
        return "list"
    if isinstance(v, dict):
        return "dict"
    return "str"


@router.get("", summary="配置全景(当前值/文件默认/是否被覆盖)")
async def get_all_config() -> dict[str, Any]:
    cur, base = get_config(), get_file_config()
    overrides = await config_repository.get_all()
    docs = _parse_field_docs()
    sections = []
    for sec in _EDITABLE:
        fields = []
        for field, default in (base.get(sec) or {}).items():
            key = f"{sec}.{field}"
            fields.append({
                "key": key, "field": field,
                "value": (cur.get(sec) or {}).get(field, default),
                "default": default,
                "type": _type_of(default),
                "overridden": key in overrides,
                "desc": docs.get(key, ""),
            })
        if fields:
            sections.append({"section": sec, "label": _SECTION_LABEL.get(sec, sec), "fields": fields})
    return {"sections": sections}


class ConfigPut(BaseModel):
    entries: dict[str, Any]   # {"section.field": value, ...}


@router.put("", summary="保存配置覆盖(写库 + 立即应用到内存)")
async def put_config(body: ConfigPut) -> dict[str, Any]:
    base = get_file_config()
    cleaned: dict[str, Any] = {}
    for key, value in body.entries.items():
        sec, _, field = key.partition(".")
        if sec not in _EDITABLE or not field or field not in (base.get(sec) or {}):
            raise HTTPException(400, f"不可编辑或未知的配置项: {key}")
        default = base[sec][field]
        # 轻类型校验:与文件默认同型(int/float 互通;bool 严格,防 1/0 混入)
        if isinstance(default, bool) != isinstance(value, bool):
            raise HTTPException(400, f"{key} 类型应为 bool")
        if isinstance(default, bool) is False and isinstance(default, (int, float)) \
                and not isinstance(value, (int, float)):
            raise HTTPException(400, f"{key} 类型应为数字")
        if isinstance(default, str) and not isinstance(value, str):
            raise HTTPException(400, f"{key} 类型应为字符串")
        if isinstance(default, list) and not isinstance(value, list):
            raise HTTPException(400, f"{key} 类型应为列表")
        if isinstance(default, dict) and not isinstance(value, dict):
            raise HTTPException(400, f"{key} 类型应为对象")
        cleaned[key] = value
    await config_repository.set_many(cleaned)
    apply_overrides(cleaned)   # 立即生效(get_config() 路径)
    return {"saved": len(cleaned)}


@router.delete("/{key}", summary="删除覆盖(恢复该项为 config.toml 默认)")
async def reset_config(key: str) -> dict[str, Any]:
    base = get_file_config()
    sec, _, field = key.partition(".")
    deleted = await config_repository.delete(key)
    if field and sec in _EDITABLE and field in (base.get(sec) or {}):
        apply_overrides({key: base[sec][field]})   # 内存回退到文件默认
    return {"deleted": deleted, "restored_default": (base.get(sec) or {}).get(field)}
