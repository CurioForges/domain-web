# Atelier 前端组件库

这是后续全部前端页面长期共用的统一组件库，范围包含 **34 个基础组件、8 个资产组件、Icon、Atelier 公共外壳和完整设计变量**，均保留。组件工坊是这套库的常驻展示入口。

业务页面统一使用 `src/library.js`，统一导入 `src/styles/index.css`。字号保持最小 12px、正文 14px；颜色、间距和主题继续由 `tokens.css` 管理。

复合组件的视觉参数统一使用设计变量：辅助文字 `--text-small`、正文 `--text-body`、小标题 `--text-title-small`、标题 `--text-title`；间距使用 `--space-1` 至 `--space-8`（以 `--space-unit` 为基准）；圆角使用 `--radius-xs/sm/md`、`--radius` 与 `--radius-pill`。正向状态使用 `--accent`，警示或选中关注项使用 `--warning`，文字和面板使用 `--ink` 与 `--surface`。图表坐标、列宽、断点等结构尺寸按组件布局保留。

## 固定应用外壳

`AtelierShell` 组合既有 AppShell 与 `AtelierSidebar`，保留左侧栏布局、Atelier logo、底部「一套语言，多种创作」文案块和 Web 连接状态。正式首页、日志页和设置页使用同一顶栏，页面只通过 `activePage` 指定面包屑位置；`/api/events` 的连接状态、主题切换和头像由外壳统一提供。开发工具页仍可用 `header` 自定义顶栏。

- `navigation`：页面自己的导航节点；未来业务导航由产品页面传入。
- `activePage`：正式页面顶栏的当前位置，可传 `home`、`logs`、`settings`，或直接传标题文字。只改变面包屑地址。`header`：没有设置 `activePage` 时使用的自定义顶栏。
- `workspace`：logo 下的小文本框名称，默认「组件工坊」。
- `onCatalog`：文案块按钮操作；默认跳转组件工坊。
- `children`：主体内容。

`AtelierShell` 持有 `/api/events` 的单一 SSE 连接，侧栏和共用顶栏复用其状态；它仅代表浏览器到 Web 域的连接，日志 SSE 仍由日志页单独显示。窄屏沿用现有侧栏折叠规则。

```jsx
import {AtelierShell,PageHeader,Panel,Button} from './library';
import './styles/index.css';

export function WorkspacePage() {
  return <AtelierShell workspace="创作工作台" activePage="home"
    navigation={<nav className="side-nav">{/* 产品导航 */}</nav>}>
    <PageHeader title="我的项目" />
    <Panel><Button onClick={createProject}>新建项目</Button></Panel>
  </AtelierShell>;
}
```

## 34 个基础组件

全部维持公开导出；`src/ui/catalog.js` 是基础组件分类清单，`src/ui/index.jsx` 统一聚合分组实现。页面不复制组件实现或直接依赖分组内部路径。

| 分组 / 实现文件 | 组件 | 主要参数 |
| --- | --- | --- |
| 布局 / layout.jsx | AppShell | sidebar/header/children |
| 布局 | SidebarNav | items/active/onChange |
| 布局 | PageHeader | eyebrow/title/children/action |
| 布局 | Panel | children/className、DOM 参数 |
| 布局 | Toolbar | children |
| 布局 | SplitPane | children |
| 表单 / forms.jsx | Button | variant/size/icon/children/className、原生按钮参数 |
| 表单 | Input | className、原生 input 参数 |
| 表单 | Textarea | 原生 textarea 参数 |
| 表单 | NumberInput | 原生数字输入参数 |
| 表单 | Select | options、原生 select 参数；选项为字符串或 value/label |
| 表单 | ComboBox | options、输入参数 |
| 表单 | Switch | checked/onChange/label |
| 表单 | Checkbox | label、原生 checkbox 参数 |
| 表单 | Field | label/help/error/children；关联控件与校验提示 |
| 表单 | FileUpload | onFile/label/help/accept/disabled；只选择文件，上传由页面决定 |
| 数据 / data.jsx | DataTable | columns/rows/rowKey；列支持 render(value,row) |
| 数据 | ListCard | title/description/action/icon |
| 数据 | Badge | tone/children |
| 数据 | Metric | label/value/detail |
| 数据 | Progress | value/label/indeterminate/indeterminateLabel |
| 数据 | Pagination | page/total/onChange；页码从 1 开始 |
| 数据 | DetailList | items：字段名和值的数组 |
| 数据 | Thumbnail | label/children |
| 反馈 / feedback.jsx | Modal | open/onClose/title/children/footer |
| 反馈 | Drawer | 同 Modal，使用侧向抽屉布局 |
| 反馈 | ConfirmDialog | open/onClose/onConfirm/title/children/confirmLabel/cancelLabel/variant |
| 反馈 | Toast | message/onClose |
| 反馈 | Tooltip | text/children |
| 反馈 | EmptyState | title/children/action |
| 反馈 | LoadingState | skeleton |
| 导航 / navigation.jsx | Tabs | items/value/onChange；支持方向键与 Home/End |
| 导航 | FilterBar | items/value/onChange；items 支持字符串或 value/label 选项，className 和 DOM 参数可透传 |
| 导航 | Accordion | title/children |

`Icon` 单独维护在 icons.jsx；不计入 34 个组件族。表单和选择组件沿用各自已有的受控接口：原生输入传 onChange(event)，Switch/Tabs/FilterBar/Pagination 传转换后的值，FileUpload 传 File；不得在页面间悄悄变更含义。

`ConfirmDialog` 不写死演示删除文案。`FileUpload` 不承诺「不会上传」或「上传成功」，相关文案和实际上传结果由页面提供。基础组件不夹带具体资产、任务或平台的业务判断。

## 8 个正式资产组件

正式组件不导入示例素材、不调用业务 API。页面负责读取 media 等域的数据，并转换成展示对象、提供授权后的媒体 URL；保存成功后由页面更新受控状态。

| 组件 | 数据与操作 |
| --- | --- |
| AssetCard | asset：id/name/type/description/thumbnail/version/status；onOpen/onSelect/selected |
| AssetPreviewer | asset 和 onClose；preview/thumbnail 为 URL，previewType 可为 image/audio/video |
| CharacterPanel | asset、details（`[[字段名,值]]`） |
| ScenePropPanel | asset、details |
| ReferenceGallery | items：`[{id,label,src}]`；可选 onSelect |
| VoiceCard | name/description/src/status；无 src 时明确显示暂无试听 |
| AssetPicker | items、selected（ID 列表）、onChange；按输入资产动态归纳类型 |
| VersionCompare | versions：`[{id,label,src}]`、currentId、onAdopt；当前采用版本由页面控制 |

```jsx
import {AssetCard,VoiceCard} from './library';

<AssetCard asset={assetView} onOpen={setPreview} />
<VoiceCard name={voice.name} description={voice.description} src={audioUrl} />
```

## 样式与展示代码

### 完整复合组件：DomainAssemblyPanel

域装配面板整块保留为公共组件，包含标题/来源、就绪汇总、响应式域卡片网格、消息统计、说明文字和可点击的详情抽屉。日志页与组件工坊复用同一实现，位置为 `src/composites/DomainAssemblyPanel.jsx`，样式已进入公共 `styles/index.css`。

参数：snapshot（`/api/assembly` 的完整数据）、error、loading、title、source、refreshInterval（毫秒，默认 5000）、可选 onDomainSelect(domain)。组件只展示数据，页面负责请求与刷新；refreshInterval 是展示标注，不能自行启动轮询。请求失败可保留上次快照并明确提示。详情随新快照更新，不保留过期的域对象。

```jsx
import {DomainAssemblyPanel} from './library';
import './styles/index.css';

<DomainAssemblyPanel snapshot={assembly} error={error} refreshInterval={5000} />
```

当前统一库为 34 个基础组件、8 个展示资产组件和 21 个复合组件（63 项），另有 Icon 和固定应用外壳。新增复合组件同样进入统一导出、展示页与验收范围。

- `styles/index.css`：可独立用于业务页的统一样式入口（tokens/base/primitives/shell/assets）。
- `styles/showcase.css`：展示页编排与装饰。
- `styles/pipeline.css`、`styles/logs.css`：现有测试管线和日志页面样式。
- `style.css`：现有应用兼容导入入口，聚合上述样式。
- `showcase/assets.jsx`：原示例资产和矢量插画，只供展示页；不从正式 library 导出。
- `main.jsx`：展示与交互演示，不能复制示例内容作为业务数据。

组件工坊继续保留全部原有示例。组件库仍为 Web 域内源码，未发布独立 npm 包；业务页面和数据接线后续按此边界构建。

## 后续前端开发约定

1. 所有页面优先组合统一库；已有按钮、表单、列表、弹窗、空态、资产展示不能在业务页面另写一套。
2. 外壳品牌、侧栏布局、底部文案块与 Web 状态长期保留。产品导航可以变化，固定框架由 AtelierShell 维护。
3. 数据和副作用归页面或业务服务；基础/资产组件接收 props 和回调。WebConnectionStatus 的 Web SSE 观察是外壳内明确的例外。
4. 颜色、字号、间距与主题使用现有 tokens。样式修正放回相应公共组件；页面 CSS 只处理页面编排。
5. 示例人物、矢量插画、测试音、模拟任务均只能留在展示代码；不得作为正式组件的隐式默认业务数据。
6. 新增组件先检查现有能力，新增或扩展后同步统一导出、分类清单、本文档和展示页。变更已有参数须同步全部调用方，不能破坏原有页面。
7. 基础库变更必须通过构建与测试；当前验收检查 34 个基础组件全部导出并实际渲染、8 个资产组件全部导出、指定外壳元素保留，以及既有 HTTP/SSE 功能。

验证：`npm run build` 和 `npm test`。测试包含公共入口独立构建、传入资产/音频地址与选中状态渲染、空态、无示例数据混入，以及现有真实内核 HTTP/SSE 回归。
`DomainAssemblyPanel` 新增 `onDomainAction(domainId, action)` 回调（start/stop/restart）。状态徽标负责发起操作，详情按钮独立；pending 仅表示请求中，就绪仍取内核 active + 业务 ping。spawning 显示启动中。Web 自身禁用启停。

## LogCard 单条日志卡片

公共入口导出 `LogCard`。必传 `record`（原始结构化日志），按 ephemeral/key/frac → progress、phase → lifecycle、其余 → record 自动切换。`startedAt` / `endedAt` 为调用者按明确执行 ID 配对后的秒级时间戳，未配对结束不猜测耗时；运行时计时，结束后冻结。`now` 可用于静态时间展示。

正文只读提取带扩展名的绝对/相对路径与 HTTP URL，支持引号包围的空格路径；默认第一条，多个文件可切换。`resolveMedia(path, file)` 由调用者提供已授权、浏览器可访问的 URL，组件不读取本地文件，也不自动访问正文中的 URL。支持音频、图片、视频预览，其他文件/不可访问媒体明确提示。`onDetails(record)` 返回未修改的原始对象。示例素材仅位于 showcase。

LogCard 多文件切换：预览区滚轮向下/向上切换下一个/上一个，不显示独立切换控件；400ms 节流。单文件保持页面滚动，Ctrl+滚轮不拦截；键盘聚焦预览区可用左右键切换。

## 第一批任务复合组件（待审核）

当前统一库：34 个基础组件 + 8 个资产组件 + 7 个复合组件，共 49 项。

| 组件 | 数据与回调 |
|---|---|
| TaskCard | `job` = scheduler.list/get 的规范化任务；`selected`、`busy`；`onAction(action,job)` 与 `onOpen(job)`。运行状态操作由域确认。 |
| PipelineSteps | `definition` = Pipeline 域推送的单管线声明；`run` = 当前 attempt；`checkpoints` = `pipelines.inspect(view=job)` 返回的数据；`onStepSelect(step)`。毫秒耗时不转成错误单位，未知步骤仍保留。 |
| SpecForm | `fields` 为域自有字段声明；`value`、`onChange`、`disabled`。支持字符串、数字、布尔、文本及枚举；未知类型显式提示。 |
| PublishTargetPicker | `accounts` 为 publishers.accounts 原数组；`value` = `[{connection_id,visibility,declaration}]`；`onChange`。connection_id 使用账号 key，空声明保留。 |
| TaskCreatePanel | `pipelines` = Pipeline 域推送的完整声明快照；`accounts`；`onSubmit({video_url,target_lang,priority,task_type,pipeline_params})`；`onProbeSource(source,{pipeline})`。无 fields 时显式 JSON 编辑；失败重提沿用同一次 request_id。 |

展示入口 `/#batch-one`。展示层通过原生 ABI 读取实际域；控件内部不自建任务状态机、不触发外部发布。已有 PipelineLab 保留用于原迁移回归。
`TaskCard` 审核调整：整行单栏，左侧 16:9 封面，右侧详细任务数据；新增 `media`（按 video_url 匹配 daemons.videos 原始数据）与 `pipelineLabel`。封面来自 thumbnail/cover_url；无封面、读取失败均明确占位，绝不虚构。显示频道、语言、优先级、创建/开始/结束、步骤计数和逐目标发布状态。
`TaskDetailsDrawer`：任务卡片查看详情的正式目标。props 为 open/onClose/job/definition/inspection/loading/error/onRefresh；inspection 原样来自 `pipelines.inspect(view=job)`，仅包含当前管线执行审计的 runs 与 checkpoints。展示所选 attempt 步骤和产物，历史尝试不借用最新输出；检查点标明跨重试共享。当前替身产物明确标识，未伪造媒体文件。

## 第二批（待审核）

| 组件 | 原生数据与接口 |
|---|---|
| TaskResultPanel | 展示 video pipeline `pipeline_summary.outputs` 的视频、原版/译制版字幕、多比例封面及文案；通过 `/api/component-job-result` 读取摘要，以任务 ID + 固定字段白名单从该任务 `data/jobs/<job_id>` 内访问产物，支持媒体 Range。 |
| SyncedMediaPlayer | video.src 与 audioTracks[{id,label,src}]、VTT subtitles；视频主时钟，音轨随播放/暂停/跳转/速度同步。 |
| CollectionSourceCard | source=daemons.channels 原行；onToggle/onCollect 回调。 |
| CollectedItemCard | item=daemons.videos/pool 原行；kind=video/news；onCreateTask/onOpenTask/onPin 回调，不虚构已关联任务。 |
| PublishAccountCard | account=publishers.accounts，status.logged_in 三态；onCheck/onLogin/onSession；不渲染 creds。 |
| LoginSessionPanel | task=publishers.tasks 的 login/session；accounts=publishers.accounts；onLogin(account) 调用 `publishers.login` 启动域内浏览器，用户手动登录，面板显示域上报状态，不读取截图或远程操控浏览器。 |
| PublishTaskCard | task_id（持久记录）/id（活动记录）、kind/status/stage/message/result；done 为发布完成，不混用 scheduler.succeeded；不凭 stage 猜百分比。 |
| PublishUploadProgress | `upload` 来自 TaskView.progress.upload；`waitingForUpload` 来自 progress.waiting_for_upload。分别展示 elapsed_sec 总耗时与 idle_sec 未推进时长，background 表示后台上传，stalled 表示停滞；平台估算字节明确标记约数。 |
| PublishTaskEvidence | `task` 为 TaskView，`onLoad(taskId)` 由调用方通过 publishers.task_evidence 读取。只展示 RPC 返回的 PNG/base64，区分终态页面与最后上传快照，标明拍摄时间、状态和步骤；历史缺图与图片过期明确提示。 |

入口 `/#batch-two`。默认实际数据，明确标识的样例只用于外观与本地合成媒体验证；样例不调用域操作。

## 第三批

| 组件 | 原生数据与接口 |
|---|---|
| ChannelPublishBindingMatrix | daemons.channels × publishers.accounts + `domain.storage.query({domain:'scheduler',category:'scheduler_channel_targets'})`；保存调用 `scheduler.channel_targets_edit`，保留逐账号 visibility/declaration，新增边用域规则默认值。 |
| PublishActivityCalendar | 与 Studio 原 `PublishActivity` 保持相同语义：以 `daemons.videos.published_at` 统计绑定频道源视频上传活跃度，不代表 Atelier 对外发布；绑定边将账号映射到频道。 |
| TermReviewPanel | 读取 Web 域通过原生 ABI 跨域读取的 `pipelines_glossary_terms`，展示 `term/translation/domains/aliases/status/source/context/gloss/origin`；支持关键词、领域、状态筛选，以及候选确认、退回、编辑、删除、清理。实际可用操作由 `pipelines.video_term_add/edit/remove/clear` 注册状态决定。 |

入口 `/#batch-three`。四个组件按当前各域真实字段构建；缺少账号、绑定、分配或术语时展示实际空态。正式页面 `/terms` 复用 `TermReviewPanel`；新增与编辑表单通过统一表单、弹窗组件完成，写操作使用上述四个处理器。

## 第四批：媒体资产库

入口 `/#batch-four`，对照 Studio `frontend/src/pages/Assets.jsx` 与 media 域插件声明。

| 组件 | 原生数据与行为 |
|---|---|
| MediaAssetLibrary | `kinds` = `media.kinds`；`assets` = `media.list` 返回的 `{kind,score,asset}`；动态类型、文本和归档筛选；选中后在详情区显示记录。页面负责加载和刷新。 |
| MediaAssetDetail | `asset` = media `AssetBase` 原始形状，`kind` = 类型插件声明；动态字段标签、文件角色与元数据、关联、标签及来源。只显示文件元信息，不构造文件 URL。 |

Web 域通过 `/api/component-batch-four` 用原生 ABI 调用只读的 `media.kinds` / `media.list`。资产文件位置是库内相对路径，资产库组件只展示目录和文件元数据。


任务视频源可以是 HTTP(S) 链接或用户选择的本地视频。管线声明 `create_spec` 字段 `{name: "source_file", type: "file"}` 时，组件显示本地文件选择器。无字段声明时仍可通过原始 JSON 显式填写来源。组件通过 `onImportSource(file)` 上传文件内容，`POST /api/task-source/import` 使用 Web 原生 C4 staging/put 归档一次并返回 `source_file: {owner, virtual_path}`。初次探测和重新验证均通过 `onProbeSource(source, {pipeline})` 调用 `engines.probe_source`（Ephemeral，每次等待 60 秒）。探测复用该 C4 引用或原 URL。提交本地任务只发送原 `source_file`，提交远端任务只发送探测返回的 `video_url`。改源、切换管线和关闭组件使旧探测响应失效。当前来源验证成功后可提交。任务视图从本地引用取文件名作为无标题时的展示，任务重试沿用 `job_id`。

来源展示元数据：新建任务将验证结果的 title、thumbnail、duration 分别传给 scheduler.submit 顶层 title、thumbnail、source_duration_sec，并随任务持久返回。TaskCard 优先使用任务自己的标题和源封面，时长优先使用来源时长；source_duration_sec 不替代成片 video_duration_sec。原链接保留在“源视频”入口。

任务卡片操作：TaskCard 以 canDelete + onAction 控制删除入口，仅允许非 running 的已声明任务状态。删除前复用 ConfirmDialog 说明只删除调度记录/检查点，保留媒体和执行审计，不停止发布任务或撤回平台稿件。JobsPage 经现有 /api/command → Durable scheduler.delete 发送 {job_id}；操作结束或失败后强制重读列表，清理失败保留页面错误。底部状态/进度与查看/控制/删除按钮组分别布局。

任务卡片域可用性：TaskCard 的 showChannel/showPublishing 由 JobsPage 现有 runtime-domains 状态镜像驱动；监控域离线隐藏频道字段，发布域离线隐藏目标标签、发布状态/错误/未启用提示及发布操作。TaskCreatePanel.showPublishTargets 同步隐藏发布目标及合集字段，不改变已保存任务参数。发布目标标签使用账号 key 跳转 /publishers?account_key=...，PublishAccountCard 提供稳定锚点与高亮；页面在账号实际加载后定位，账号缺失明确提示，不靠额外轮询。
