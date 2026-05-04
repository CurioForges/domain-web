"""通用 HTTP 错误体（与 FastAPI HTTPException 默认 JSON 形状对齐）。"""

from __future__ import annotations

from pydantic import BaseModel, Field


class ApiErrorDetail(BaseModel):
    """简单 ``HTTPException`` 的 JSON：``{"detail": "<str>"}``。

    **422** 校验失败仍由 OpenAPI 自带的 ``HTTPValidationError`` 描述（``detail`` 为数组），
    本模型仅用于文档化 4xx/5xx 的字符串 ``detail``，避免 ``list[Any]`` 在部分版本生成 OpenAPI 时
    混入不可 JSON 序列化的内部对象。
    """

    detail: str = Field(description="错误说明（字符串）")
