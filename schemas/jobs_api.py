"""Jobs API 响应模型（与 ``PipelineManager`` / ``_row_to_dict`` 对齐）。"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class JobCreateResponse(BaseModel):
    job_id: str
    status: str


class JobRecord(BaseModel):
    """单条任务记录（列表项或 ``GET /jobs/{{id}}`` 主体，不含 pipeline 大字段）。"""

    model_config = ConfigDict(extra="allow")

    job_id: str
    video_url: str
    target_lang: str
    status: str
    priority: int = 5
    error_msg: str | None = None
    publish_status: str
    published_at: str | None = None
    publish_error: str | None = None
    publish_payload: dict[str, Any] | None = None
    channel_id: str | None = None
    connection_id: str | None = None
    subtitle_status: str = "pending"
    pipeline_params: dict[str, Any] | None = None
    cover_url: str | None = None
    progress: float = 0.0
    progress_message: str = ""
    created_at: str | None = None
    updated_at: str | None = None
    started_at: str | None = None
    ended_at: str | None = None
    video_duration_sec: float | None = Field(
        default=None, description="成片时长(秒);仅 GET /jobs/{job_id} 可解析 pipeline_summary 时返回"
    )
    publish_data: dict[str, Any] | None = Field(
        default=None,
        description="仅 GET /jobs/{job_id} 在可解析 pipeline_summary 时可能包含，用于发布重试等",
    )


class JobListResponse(BaseModel):
    total: int
    page: int
    page_size: int
    items: list[JobRecord]


class JobProgressResponse(BaseModel):
    job_id: str
    status: str
    publish_status: str | None = None
    publish_error: str | None = None
    progress_pct: float
    message: str | None = None


class StartPipelineResponse(BaseModel):
    ok: bool = True
    job_id: str
    pipeline_queue_depth: int
    queued: bool
    queue_position: int
    active_job_id: str | None = None
    run_mode: str


class DeleteJobResponse(BaseModel):
    ok: bool = True
    deleted: bool
    cancel_requested: bool
    purge_scheduled: bool
    job_id: str
