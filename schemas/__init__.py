"""OpenAPI / 路由层 Pydantic 模型（与业务返回对齐）。"""

from src.web.schemas.common import ApiErrorDetail
from src.web.schemas.jobs_api import (
    DeleteJobResponse,
    JobCreateResponse,
    JobListResponse,
    JobProgressResponse,
    JobRecord,
    StartPipelineResponse,
)

__all__ = [
    "ApiErrorDetail",
    "DeleteJobResponse",
    "JobCreateResponse",
    "JobListResponse",
    "JobProgressResponse",
    "JobRecord",
    "StartPipelineResponse",
]
