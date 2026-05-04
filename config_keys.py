"""从 config.toml / 环境推导 API 密钥集合。"""

from __future__ import annotations

from typing import Any


def resolve_api_keys(cfg: dict[str, Any]) -> set[str]:
    api_cfg = cfg.get("api") or {}
    raw = api_cfg.get("api_keys")
    keys: set[str] = set()
    if isinstance(raw, list):
        keys = {str(k).strip() for k in raw if k is not None and str(k).strip()}
    elif isinstance(raw, str) and raw.strip():
        keys = {raw.strip()}
    if keys:
        return keys
    server_key = (cfg.get("server") or {}).get("api_key")
    if server_key is not None and str(server_key).strip():
        return {str(server_key).strip()}
    return set()
