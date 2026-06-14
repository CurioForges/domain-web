from src.web.routes.auth_import import router as auth_import_router
from src.web.routes.connections import router as connections_router
from src.web.routes.jobs import router as jobs_router
from src.web.routes.monitor import router as monitor_router
from src.web.routes.platforms import router as platforms_router
from src.web.routes.publish_proxy import router as publish_proxy_router
from src.web.routes.system import router as system_router
from src.web.routes.bilibili_oauth import router as bilibili_oauth_router
from src.web.routes.youtube_oauth import router as youtube_oauth_router

__all__ = [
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
