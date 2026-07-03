"""Jobs API：创建/查询/运行/删除/进度/结果/列表，对应 PipelineManager。"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field

from src.pipeline.manager import get_manager, JobStatus
from src.web.schemas.common import ApiErrorDetail
from src.web.schemas.jobs_api import (
    DeleteJobResponse,
    JobCreateResponse,
    JobListResponse,
    JobProgressResponse,
    JobRecord,
    StartPipelineResponse,
)

router = APIRouter(prefix="/api/v1/jobs", tags=["jobs"])

_JOB_NOT_FOUND = {
    "description": "任务不存在",
    "model": ApiErrorDetail,
}


class JobCreateRequest(BaseModel):
    """创建任务请求体；示例放在模型级 ``json_schema_extra``，避免逐字段 ``Field(examples=…)`` 在部分环境下污染 OpenAPI 序列化。"""

    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "video_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                    "target_lang": "zh",
                    "priority": 5,
                    "pipeline_params": None,
                },
                {
                    "video_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                    "target_lang": "zh",
                    "priority": 5,
                    "pipeline_params": {"publish_to_platform": True},
                },
            ]
        }
    )

    video_url: str
    target_lang: str
    task_type: str = Field(
        default="video_translate",
        description="任务类型(决定走哪条管线,见 src/task/pipelines 注册表);默认视频本地化。",
    )
    priority: int = Field(default=5, ge=0, le=10)
    pipeline_params: dict[str, Any] | None = Field(
        default=None,
        description="可选管线参数（如 publish_to_platform）；在 JSON 中可显式写 null。",
    )


@router.post(
    "",
    summary="创建任务",
    description=(
        "若已存在相同 `video_url` 的任务，直接返回该任务的 `job_id` 与当前 `status`；"
        "否则新建（`idle` 空闲待启）。需再调用「启动管线」才会排队执行；`pipeline_params` 可选。"
    ),
    response_model=JobCreateResponse,
)
async def create_job(body: JobCreateRequest) -> JobCreateResponse:
    data = await get_manager().create_job(
        video_url=body.video_url,
        target_lang=body.target_lang,
        priority=body.priority,
        pipeline_params=body.pipeline_params,
        task_type=body.task_type,
    )
    return JobCreateResponse.model_validate(data)


@router.get(
    "/stats",
    summary="任务计数（按状态聚合）",
    description="返回 total/queued/running/succeeded/failed/cancelled/published/pending，覆盖全部任务，不受分页限制。",
)
async def get_job_stats() -> dict[str, int]:
    return await get_manager().job_stats()


@router.get(
    "/{job_id}",
    summary="查询任务",
    description=(
        "返回单条任务当前状态与元数据；在可解析 `pipeline_summary` 时可能含 `publish_data`（便于仅发布重试）。"
        "不含完整管线大字段（如整段 ASR）。"
    ),
    response_model=JobRecord,
    responses={404: _JOB_NOT_FOUND},
)
async def get_job(job_id: str) -> JobRecord:
    data = await get_manager().get_job(job_id)
    return JobRecord.model_validate(data)


@router.post(
    "/{job_id}/run",
    summary="启动管线",
    description=(
        "将任务放入单 worker 队列串行执行（全量翻译或仅发布等由管理器根据磁盘结果推断 `run_mode`）。"
        "若已有任务在跑，本任务会排队；若已在队列或正在运行则 **409**。"
    ),
    response_model=StartPipelineResponse,
    responses={
        404: _JOB_NOT_FOUND,
        409: {
            "description": "任务正在执行中，或已在队列中",
            "model": ApiErrorDetail,
        },
    },
)
async def run_pipeline(job_id: str) -> StartPipelineResponse:
    data = await get_manager().start_pipeline(job_id)
    return StartPipelineResponse.model_validate(data)


class PublishJobRequest(BaseModel):
    connection_ids: list[str] = Field(
        ..., min_length=1, description="发布目标 connection_id 列表(至少一个)"
    )


@router.post(
    "/{job_id}/publish",
    summary="设定发布目标并发布",
    description=(
        "为任务(重新)设定发布目标 `connection_ids`(写入 `pipeline_params` 的 "
        "`publish_to_platform`+`publish_targets`),随后按 publish_only 触发发布。"
        "用于手动建任务时未设目标、完成后补设目标发布,或更换目标重发。"
    ),
    response_model=StartPipelineResponse,
    responses={404: _JOB_NOT_FOUND, 409: {"description": "任务正在执行中或已在队列", "model": ApiErrorDetail}},
)
async def publish_job(job_id: str, body: PublishJobRequest) -> StartPipelineResponse:
    data = await get_manager().publish_job(job_id, body.connection_ids)
    return StartPipelineResponse.model_validate(data)


@router.delete(
    "/{job_id}",
    summary="停止并删除任务",
    description=(
        "未在运行时：取消并删除库记录。"
        "正在运行时：标记取消并在当前步骤结束后删除（见返回体 `cancel_requested` / `purge_scheduled`）。"
    ),
    response_model=DeleteJobResponse,
    responses={404: _JOB_NOT_FOUND},
)
async def delete_job(job_id: str) -> DeleteJobResponse:
    data = await get_manager().delete_job(job_id)
    return DeleteJobResponse.model_validate(data)


class DequeueJobResponse(BaseModel):
    ok: bool
    job_id: str
    status: str


@router.post(
    "/{job_id}/dequeue",
    summary="退出运行队列(保留任务)",
    description=(
        "把排队中的任务移出运行队列、保留任务记录(转 `idle` 空闲待启),之后可再「启动管线」。"
        "与删除不同:不删库记录、重启不会自动归队。运行中的任务无法退出队列(**409**,需走删除)。"
    ),
    response_model=DequeueJobResponse,
    responses={
        404: _JOB_NOT_FOUND,
        409: {"description": "任务正在执行中,无法退出队列", "model": ApiErrorDetail},
    },
)
async def dequeue_job(job_id: str) -> DequeueJobResponse:
    data = await get_manager().dequeue_job(job_id)
    return DequeueJobResponse.model_validate(data)


@router.get(
    "/{job_id}/progress",
    summary="进度",
    description=(
        "轻量进度摘要（非 SSE）。`progress_pct` 为粗粒度占位：running≈50%、succeeded=100%，其余为 0；"
        "详细阶段见任务状态与 `message`。"
    ),
    response_model=JobProgressResponse,
    responses={404: _JOB_NOT_FOUND},
)
async def get_progress(job_id: str) -> JobProgressResponse:
    job = await get_manager().get_job(job_id)
    status = str(job["status"])
    if status == JobStatus.SUCCEEDED:
        pct = 100.0
    elif status == JobStatus.RUNNING:
        pct = round(float(job.get("progress") or 0.0) * 100, 1)
    else:
        pct = 0.0
    return JobProgressResponse(
        job_id=job_id,
        status=status,
        publish_status=job.get("publish_status"),
        publish_error=job.get("publish_error"),
        progress_pct=pct,
        message=job.get("progress_message") or job.get("error_msg"),
    )


@router.get(
    "/{job_id}/result",
    summary="结果（已结束才返回）",
    description=(
        "仅当状态为 `succeeded` 或 `failed` 时返回与「查询任务」相同形状的记录；"
        "否则 **409**（任务尚未结束）。"
    ),
    response_model=JobRecord,
    responses={
        404: _JOB_NOT_FOUND,
        409: {"description": "任务尚未结束（queued / running 等）", "model": ApiErrorDetail},
    },
)
async def get_result(job_id: str) -> JobRecord:
    job = await get_manager().get_job(job_id)
    if job["status"] not in (JobStatus.SUCCEEDED, JobStatus.FAILED):
        raise HTTPException(409, "任务尚未结束")
    return JobRecord.model_validate(job)


@router.get(
    "/{job_id}/cover",
    summary="封面图片",
    description="返回任务封面缩略图（640px 宽 JPEG）；原图用于发布，此端口返回压缩版。任务未完成或无封面时 404。",
    responses={404: _JOB_NOT_FOUND},
)
async def get_cover(job_id: str) -> FileResponse:
    final_dir = Path("data") / "jobs" / job_id / "final"
    cover = final_dir / "cover.jpg"
    if not cover.exists():
        raise HTTPException(status_code=404, detail="封面不存在")
    thumb = final_dir / "cover_thumb.jpg"
    if not thumb.exists():
        import asyncio, subprocess
        await asyncio.to_thread(
            subprocess.run,
            [
                "ffmpeg", "-y", "-i", str(cover),
                "-vf", "scale=640:-1",
                "-q:v", "8",
                str(thumb),
            ],
            capture_output=True,
        )
        if not thumb.exists():
            return FileResponse(str(cover), media_type="image/jpeg")
    return FileResponse(str(thumb), media_type="image/jpeg")


@router.get(
    "/{job_id}/publish-status",
    summary="各平台实时发布状态",
    description=(
        "各平台统一返回 {platform, label, status, error, open_url}，不分平台特判。"
        "open_url 由发布引擎产出、经回调落 publish_record（platform_url）；主服务不构造任何平台链接。"
    ),
)
async def get_publish_status(job_id: str) -> dict[str, Any]:
    from src.datastore import publish_record_repository

    data = await get_manager().get_job(job_id)
    outputs = ((data.get("publish_data") or {}).get("outputs") or {})
    payload = data.get("publish_payload") or {}
    # 派发结果(可能是 fire-and-forget 提交态/失败/旧全量),按平台收敛;outputs 优先,payload 兜底
    dispatch: dict[str, dict[str, Any]] = {}
    order: list[str] = []
    for src in (outputs.get("publish") or [], payload.get("publish_results") or []):
        for r in src:
            if not isinstance(r, dict):
                continue
            plat = str(r.get("platform") or "")
            if plat and plat not in dispatch:
                dispatch[plat] = r
                order.append(plat)
    # 引擎回调落库的权威结果(含引擎产出的 platform_url)
    rec_by_plat = {str(r.get("platform")): r for r in await publish_record_repository.list_by_job(job_id)}
    for plat in rec_by_plat:
        if plat not in dispatch:
            order.append(plat)

    items: list[dict[str, Any]] = []
    for plat in order:
        key = plat[len("engine_"):] if plat.startswith("engine_") else plat
        label = "B站" if plat == "bilibili" else key
        rec = rec_by_plat.get(plat)
        r = dispatch.get(plat) or {}
        # url 一律取自引擎(publish_record.platform_url 优先;旧任务回退当时同步落在结果里的 url)。
        # 主服务绝不自己拼平台链接 —— 引擎没给就没有。
        url = (rec.get("platform_url") if rec else None) or (r.get("url") or None)
        if r.get("error"):
            status = "failed"
        elif rec or url or r.get("video_id"):
            status = "success"
        else:
            status = "pending"   # fire-and-forget 已提交,待引擎回调
        items.append({
            "platform": key,
            "label": label,
            "account": None,
            "status": status,
            "error": r.get("error"),
            "open_url": url if status == "success" else None,
        })
    return {"items": items}


@router.get(
    "/{job_id}/metrics",
    summary="指标时序（增长曲线数据）",
    description="返回该任务已发布视频在各平台的指标采样序列（按时间升序），来源 platform_stats。可选 platform 过滤。",
)
async def get_job_metrics(job_id: str, platform: str | None = Query(default=None)) -> dict[str, Any]:
    from src.datastore import stats_repository
    items = await stats_repository.list_job_metrics(job_id, platform=platform)
    return {"job_id": job_id, "items": items}


@router.get(
    "",
    summary="任务列表",
    description="分页列出任务；`status` 可过滤（与库内 `jobs.status` 一致，如 queued/running/succeeded/failed）。",
    response_model=JobListResponse,
)
async def list_jobs(
    status: str | None = Query(default=None, description="按状态过滤，不传则全部"),
    task_type: str | None = Query(default=None, description="按任务类型过滤，不传则全部"),
    page: int = Query(default=1, ge=1, description="页码，从 1 起"),
    page_size: int = Query(default=20, ge=1, le=200, description="每页条数，最大 200"),
) -> JobListResponse:
    data = await get_manager().list_jobs(status=status, page=page, page_size=page_size,
                                         task_type=task_type)
    return JobListResponse.model_validate(data)
