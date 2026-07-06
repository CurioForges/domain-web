from src.web.routes.auth_import import router as auth_import_router
from src.web.routes.connections import router as connections_router
from src.web.routes.jobs import router as jobs_router
from src.web.routes.monitor import router as monitor_router
from src.web.routes.platforms import router as platforms_router
from src.web.routes.publish_proxy import router as publish_proxy_router
from src.web.routes.system import router as system_router
from src.web.routes.bilibili_oauth import router as bilibili_oauth_router
from src.web.routes.youtube_oauth import router as youtube_oauth_router
from src.web.routes.scheduler import router as scheduler_router
from src.web.routes.digest import router as digest_router
from src.web.routes.logs import router as logs_router
from src.web.routes.sysconfig import router as sysconfig_router

__all__ = [
    "scheduler_router",
    "digest_router",
    "logs_router",
    "sysconfig_router",
    "auth_import_router",
    "connections_router",
    "system_router",
    "youtube_oauth_router",
    "bilibili_oauth_router",
    "jobs_router",
    "monitor_router",
    "platforms_router",
    "publish_proxy_router",
]
