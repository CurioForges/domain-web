"""web 域窗口 —— HTTP 接口层。

职责:接外部请求转为总线命令;订阅管线事件转发给前端(SSE)。
"""

from __future__ import annotations

from atelier_core.core.contracts import Message

DOMAIN = "web"


class JobRequested(Message):
    """用户经 API 请求建任务(命令)。"""

    video_url: str
    target_lang: str = "zh"
    task_type: str = "video_translate"
    priority: int = 0
    pipeline_params: dict | None = None


class JobCancelRequested(Message):
    """取消任务:queued 直接取消;running 置协作探针(runner 检查点自停)。"""

    job_id: str


class JobRepublishRequested(Message):
    """重试发布:任务已成功但发布失败(publish_status=failed)时,只重走发布出闸
    (产物已在盘上,不重跑管线)。前提校验在 scheduler(必须 succeeded+有发布意图)。"""

    job_id: str


class JobPublishDiscardRequested(Message):
    """丢弃失败的发布:人工确认不再重试,发布态置 discarded(终态,失败列表不再显示)。
    任务行与产物不动——只是放弃发布环节;此后仍可经 republish 重新拉起。"""

    job_id: str


class JobDeleteRequested(Message):
    """删除任务(从列表移除):仅终态/idle 可删;running 拒绝(须先取消)。"""

    job_id: str


class DigestCollectRequested(Message):
    """用户点了"立即采集"(全量:所有 RSS/热榜源汇入资讯池)。"""


class DigestCollectSourceRequested(Message):
    """逐源采集:只从这一个内容源抓取汇入资讯池(kind+value 定位)。"""

    kind: str
    value: str


class DigestPoolEditRequested(Message):
    """资讯池编辑动作:pin(置顶)/ unpin / delete(排除)。"""

    action: str
    url_hash: str


class MonitorChannelAddRequested(Message):
    """登记监控频道(URL / @handle / UC频道ID)。"""

    channel_input: str
    channel_name: str = ""
    collection_name: str = ""    # 发布合集父级覆盖:空=默认取频道名;填=覆盖(监控源设置)
    auto_job: bool = False
    poll_interval: int = 3600
    max_duration: str = ""       # 空="all"(不限时长);否则分钟数字符串
    task_type: str = "video_translate"   # 频道绑定:自动建什么任务
    domain: str = ""             # 频道绑定的领域 slug(S04 术语层按域;空=通用池)
    target_lang: str = ""        # 频道绑定的配音目标语言(空=回落全局 auto_job_target_lang)
    include_videos: bool = True   # 抓普通(长)视频列表
    include_shorts: bool = False  # 抓 Shorts 列表(与普通视频是两条独立列表,可同时开)
    singing_detect: bool = True  # 频道绑定:自动任务唱检开关(继承进 auto-job)
    cover_generate: bool = True  # 频道绑定:自动任务封面产出开关(继承进 auto-job)


class MonitorChannelEditRequested(Message):
    """频道配置列补丁(task_type/auto_job/poll_interval/max_duration_minutes/
    channel_name;不触发身份解析)。白名单外字段由 daemons 显式拒绝。"""

    channel_id: str
    values: dict


class MonitorChannelRemoveRequested(Message):
    """移除监控频道(级联清理其视频记录)。"""

    channel_id: str


class ChannelTargetsEditRequested(Message):
    """频道→发布目标绑定编辑(scheduler 域表,发布链语义):
    整表置换该频道的目标集合,空列表=解绑。发布时现读现解析,禁静默回退。"""

    channel_id: str
    # 每项 = 一条 (频道×账号) 边 {connection_id, visibility, declaration}(per-edge 发布设置)
    targets: list[dict] = []


class MonitorPollRequested(Message):
    """立即轮询全部频道(忽略到期与冷却)。"""


class MonitorPollChannelRequested(Message):
    """立即轮询单个频道(逐源采集:发现该频道新视频)。"""

    channel_id: str


class MonitorDigestSourceAddRequested(Message):
    """登记一个 news_digest 采集源(一行一源)——源登记归监控层。
    kind: rss|rss_intl|hotlist|searxng_engine;value=feed URL / 热榜名 / 引擎名。"""

    kind: str
    value: str
    name: str = ""


class MonitorDigestSourceEditRequested(Message):
    """编辑一个 news_digest 采集源的配置(启用/备注;kind/value 不可改,要改删了重建)。"""

    source_id: int
    values: dict


class MonitorDigestSourceRemoveRequested(Message):
    """移除一个 news_digest 采集源(按行 id)。"""

    source_id: int


class PublishersLoginRequested(Message):
    """publishers 域添加/重登账号:进程域子进程弹出浏览器等扫码,截图经 live/frame SSE 显示。

    account_key 传值 = 重登已有账号(就地复用 profile,保会话历史防降权);
    空 = 新增账号开全新 profile。platform 空 + account_key 有值时由账号行推断平台。"""

    platform: str = ""           # douyin / kuaishou / xiaohongshu / shipinhao / bilibili
    account_key: str = ""


class PublishersAccountDeleteRequested(Message):
    """删除 publishers 账号:删 publishers_accounts/_account_status 行 + profile 目录;
    发 publishers/account/changed(removed),前端直读表刷新。"""

    account_key: str             # 如 "douyin:53150199715"


class PublishersCheckRequested(Message):
    """手动重检某账号登录态(force whoami);account_key 空=全部到期账号。"""

    account_key: str = ""
    force: bool = False


class PublishersInputRequested(Message):
    """登录交互反向输入(离散意图):把前端在 live 帧上的操作喂给子进程 live_page。
    action=click|type|key|drag|scroll;data 承载该意图参数(坐标/文本/键位等)。"""

    task_id: str
    action: str
    data: dict = {}


class PublishersPublishCancelRequested(Message):
    """手动终止进行中的发布任务:取消子进程里该 task 的执行协程(关浏览器/断上传),
    判 cancelled 并回流 finished(ok=False)。给前端「发布任务」进行中项一个终止按钮。"""

    task_id: str


class KbTermAddRequested(Message):
    """新增知识库术语(人工 curated,status=active)。domains=领域 slug 列表(空=通用池);
    aliases=变体拼写。按 (term,译名) 聚合:已存在则并 domains/aliases、不新建。"""

    term: str
    translation: str
    domains: list = []
    aliases: list = []
    gloss: str = ""                      # 可选:一句话"这是什么"(喂翻译当理解上下文,尤其专名)


class KbTermEditRequested(Message):
    """编辑知识库术语(按行 id 补丁:domains/term/translation/aliases/status/gloss)。白名单外字段忽略。"""

    row_id: int
    values: dict


class KbTermRemoveRequested(Message):
    """删除知识库术语(按行 id)。"""

    row_id: int


class KbCandidatesClearRequested(Message):
    """一键清理候选词(status=pending 的术语);domain 可选(空=全部;非空=domains 含该 slug 的)。
    确认词(active)不动。"""

    domain: str = ""


class SettingsEditRequested(Message):
    """运行时设置编辑(通用):目标域 + 字段补丁。

    各设置拥有域订阅同一 topic,按 domain 过滤后经自己的 Settings 模型校验合并
    ——新域加设置表零改 web。非法字段/类型由拥有域显式拒绝(pydantic 抛错进死信)。"""

    domain: str
    values: dict


PUBLISHES = {
    "web/job/requested": JobRequested,
    "web/job/cancel_requested": JobCancelRequested,
    "web/job/delete_requested": JobDeleteRequested,
    "web/job/republish_requested": JobRepublishRequested,
    "web/job/publish_discard_requested": JobPublishDiscardRequested,
    "web/digest/collect_requested": DigestCollectRequested,
    "web/digest/collect_source_requested": DigestCollectSourceRequested,
    "web/digest/pool_edit_requested": DigestPoolEditRequested,
    "web/monitor/channel_add_requested": MonitorChannelAddRequested,
    "web/monitor/channel_edit_requested": MonitorChannelEditRequested,
    "web/monitor/channel_remove_requested": MonitorChannelRemoveRequested,
    "web/channel/targets_edit_requested": ChannelTargetsEditRequested,
    "web/monitor/poll_requested": MonitorPollRequested,
    "web/monitor/poll_channel_requested": MonitorPollChannelRequested,
    "web/monitor/digest_source_add_requested": MonitorDigestSourceAddRequested,
    "web/monitor/digest_source_edit_requested": MonitorDigestSourceEditRequested,
    "web/monitor/digest_source_remove_requested": MonitorDigestSourceRemoveRequested,
    "web/publishers/login_requested": PublishersLoginRequested,
    "web/publishers/account_delete_requested": PublishersAccountDeleteRequested,
    "web/publishers/check_requested": PublishersCheckRequested,
    "web/publishers/input_requested": PublishersInputRequested,
    "web/publishers/publish_cancel_requested": PublishersPublishCancelRequested,
    "web/kb/term_add_requested": KbTermAddRequested,
    "web/kb/term_edit_requested": KbTermEditRequested,
    "web/kb/term_remove_requested": KbTermRemoveRequested,
    "web/kb/candidates_clear_requested": KbCandidatesClearRequested,
    "web/settings/edit_requested": SettingsEditRequested,
}

# web 不订阅任何 topic:前端的实时流(SSE)走内核观察者钩子(与哨兵同轨,
# 旁路看全量消息,丢帧可容忍)——用订阅实现会给每条持久消息记一笔要 ack 的
# 投递账,纯属浪费。此前声明的 pipeline/# 等槽位是错位契约,已归正。
SUBSCRIBES: dict[str, str] = {}
