# Node web 域与 Atelier 组件工坊

由正式 Atelier Kernel v0.1.8 管理的 Node 子进程。React 页面与内核之间通过 HTTP/SSE → 官方 Node SDK → 独立匿名管道连接。公共组件、固定 Atelier 外壳与业务页用法见 [COMPONENTS.md](COMPONENTS.md)。

## 启动

变体根目录执行 `./start-web.sh`，浏览器打开 http://127.0.0.1:8790 。默认只绑定本机回环地址。

首次安装和构建：

```bash
cd domains/web
npm ci
npm run build
npm test
```

`npm start` 是供内核托管的域进程入口，应由变体根目录的 `kernel_boot.json` 启动。不要在普通终端单独运行它来模拟内核连接。

`ATELIER_WEB_PORT` 可覆盖域 HTTP 端口。启动脚本以 headless 模式运行内核，内置 web_ui 关闭。Web 通过官方 SDK 的 queryLogsAsync / queryProgressAsync / onLog 取得历史与实时日志；runtime.listDomains / onObservation 订阅全局消息事件。onObservation / onTelemetry / onNotify 以独立 SSE 事件类型提供给浏览器。无内核 HTTP 代理，无 8791 依赖。

## 运行日志

打开 `/logs` 或点击侧栏「运行日志」。页面通过 `/api/logs` 和 `/api/logs/stream` 读取正式内核的历史记录与实时 SSE，通过内核状态观察流展示域状态和路由；装配读取不向各域扇出 Ping。引擎状态来自 Kernel Runtime，调用审计按需通过 `engines.inspect` 更新。提供日志记录表、生命周期时间线、实时进度卡片三种视图，支持来源域、组件、级别和关键词筛选，暂停恢复、详情与当前视图 JSON 导出。实时进度分为等待、百分比、处理中、最近完成；不按严重级别筛选。

历史窗口最多 2000 条，没有游标翻页；浏览器缓存同样有界。v0.1.1 日志协议含内核绑定的 source_domain，页面提供来源筛选，旧日志显示未知。就绪探测证明处理器可响应，不等于真实模型推理验收。接口不可达时明确报错；内核历史接口自身将数据库查询错误转为空列表的行为仍受原实现限制。完整说明见 `../../docs/WEB_LOGS.md`。

## 统一组件库（长期保留全部组件）

- `src/tokens.css`：深浅主题、语义色、间距与字体变量。小字统一使用 `--text-small:12px`，正文 `--text-body:14px`，组件、日志和管线页共用。
- `src/ui/index.jsx`：完整保留 34 个基础组件族与 Icon，按 layout/forms/data/feedback/navigation 分组；正式分类清单在 `src/ui/catalog.js`。
- `src/assets/index.jsx`：8 个参数驱动的正式资产组件，不内置展示人物或测试音。
- `src/showcase/assets.jsx`：原有示例素材与演示组件，仅供组件展示页。
- `src/shell/AtelierShell.jsx`：共用侧栏、Atelier logo、底部文案块与真实 Web 连接状态。
- `src/library.js`：统一导出入口，业务页导入 `src/styles/index.css`；展示与诊断页面样式单独管理。
- `src/main.jsx`：完整组件展示页及演示状态；不代表生产业务页面。

每个组件都有独立展示块。页面支持分区导航、中文/英文组件搜索、主题切换、主题变量 JSON 导出、键盘交互、弹窗与资产选择联动。图像使用仓内原创 SVG；音频为一秒合成测试音，不是真实声线。上传组件仅选择本地文件，不发送文件内容。

```jsx
import { Button, Field, Input } from './src/library';
import './src/styles/index.css';

<Field label="项目名称"><Input value={name} onChange={e => setName(e.target.value)} /></Field>
<Button variant="primary" onClick={save}>保存</Button>
```

组件库当前属于此 web 域内的共享源码；尚未发布独立 npm 包。

## 域契约与边界

页面内部的只读业务查询和就绪探测显式使用 Ephemeral：仍收齐四阶段回执，终态不在内核账本重复驻留。
任务提交/取消/重试等操作保持 Durable；处理器调试控件仍尊重用户选择的 message_type，不统一覆写。
内置基础设施查询继续优先使用 SDK，生命周期观察事件只含元信息，完整查询结果来自原 SDK 返回值。
`/api/assembly` 原样附带 SDK runtime.query 的 ledger 驻留计数，仅作内核诊断，不包含消息载荷，也不决定域的就绪状态。

任务创建用的管线清单由 `pipelines` 域主动推送至 `web.pipeline_registry_update`，使用 Durable 完整快照 `{owner_epoch, revision, pipelines}`；Web 校验 Runtime 实例代际与 revision 后整体替换内存声明。当前域状态从 Kernel `DomainStateSnapshot` 缓存读取，普通设置、任务创建等 API 不为检查域状态重复查询 Runtime。Web 启动后每 30 秒只向固定上游 `pipelines.ping` 发一次 Ephemeral 探测，用于发现声明版本变化并恢复完整快照；首次就绪、实例代际/声明版本变化或探测恢复后，通过 Durable `pipelines.consumer_ready` 请求上游向当前 Web 实例重推完整快照。连续 4 次探测失败时隐藏缓存管线；Kernel Runtime 快照显示上游非 Active 时立即隐藏。Web 不查询 `task.catalog` 或扫描处理器目录。

设置字段可用 `options_ref` 引用管线声明，例如 `@task_types.video_translate.target_lang` 对应 `pipelines[].id` 与 `create_spec[].name`。Web 在注册时读取当前选项，并在设置读取/保存时按最新有效快照重新解析；上游未就绪时先保留引用，字段暂时只读，避免域启动顺序影响设置注册。

| 处理器 | 输入 | 输出 |
| --- | --- | --- |
| `web.ping` | 空对象或探针数据 | `{ ok: true, domain: "web", library: "atelier-ui" }` |
| `web.event` | `data` 为业务事件对象 | 向当前 SSE 客户端推送 `business` 事件，返回订阅数 |

对外提供健康、事件流、内核探针和静态文件；`/api/handlers` 查询真实注册表，`/api/handler-call`、`/api/handler-result`、`/api/handler-forget` 支持测试控件按官方 SDK 消息 ID 调用、等待与释放结果。SSE 展示本域提交消息的回执；内核日志另走观察接口代理。

管线任务页使用通用 `GET /api/snapshot` 和白名单 `POST /api/command`（submit/cancel/retry）。任务与提交仍由 Scheduler/Task 消息处理；动态创建表单来自 Pipeline 域推送到 Web 的声明快照。

RPC 请求关联、终态处理与超时清理由正式 Node SDK 0.1.8 统一负责，旧 `bridge.mjs` 已移除。协议使用专用匿名管道，stdout/stderr 独立作为诊断流；结构化日志经 `domain.logger` 上报。

## 验证

`npm test` 共 11 项，包含公共组件入口独立构建、传入资产/音频数据与选中状态渲染、无演示素材混入，以及日志和正式内核 HTTP/SSE、消息回执与恢复测试。隔离数据库放在变体 `tmp/web-integration/` 和 `tmp/logs-integration/`。集成测试要求已构建页面。

展示数据不会写入生产数据库。生产域接入、真实素材上传和文件播放授权不在当前展示页实现范围内。

## 页面边界

- `/`：正式空白首页，只有品牌、统一外壳、主题切换与 Web 连接状态，无实验导航。
- `/dev/components`：隐藏的复合组件工坊，只能通过地址直接打开。
- `/dev/assets`：隐藏的设计资产库，保留基础组件和资产组件示例。
- `/logs`、`/handlers`、`/dev/pipeline`：独立开发工具页，不出现在正式首页导航。

页面入口在 `src/pages/home/` 与 `src/pages/development/`，由 `src/main.jsx` 按路径延迟加载。
可复用组件仍在 `src/ui/`、`src/assets/`、`src/composites/`、`src/shell/`，通过 `src/library.js` 导出。
开发页不被 UI 索引是导航约定，不是访问鉴权。

日志卡片聚合在 `src/log-stream-model.mjs`，先以来源域、组件、操作种类、操作 ID 配对，再筛选。旧无 ID 的 start/finish 仅在同域同组件同种类内按顺序配对；开始记录不在窗口内时不伪造精确耗时。批量卡片可从引擎调用审计恢复边界，原始日志保留在详情。`GET /api/logs/state` 通过 SDK 查询内核运行态，并按需读取引擎调用审计；它不实现调度、重试或消息追踪。只有实际终态才显示完成或取消；缺少结束日志而确认已退出的显示已中断，观测到的停止时间只表示耗时上界（≤），查询失败则冻结为状态待确认。

批量日志使用 LogCard 进度形态（INFO 后百分比、底部贯穿进度条），按实际 completed_items/batch_size 更新；失败或取消保留已有进度，不填成 100%。聚合卡可内联展开子日志，子卡复用 LogCard；展开区限高可滚动且隐藏滚动条。卡片以域和 call_id 保持稳定身份，实时数据更新不会重置展开状态。历史批次成功可显示全部完成，缺少实际完成数的失败历史明确显示数量未知。

日志页性能约束：历史数据窗口与 DOM 窗口分离。VirtualLogList 按真实可变行高只挂载视口及少量缓冲卡片；展开状态由页面按稳定卡片 key 保留，卡片移出视口后重新挂载也不丢失。滚动容器禁用浏览器自动锚定，运行态轮询不触发自动回顶。SSE 日志按 50ms 合并更新，避免逐帧重排整列；时间格式器复用。未显示的历史仍保留在原窗口，可正常滚动查看，不通过截断数据模拟流畅。

站内页面跳转统一由 main.jsx 的 Application 处理，普通点击使用 History API 与 React transition；首页、日志页、侧栏和品牌链接共享同一规则。浏览器前进后退走 popstate；外链、下载、同页锚点、修饰键点击及新标签链接保留浏览器原生行为。页面首次直接打开仍可由服务器提供入口。

## Web 实时出口资源边界

`GET /api/events` 默认只提供连接确认与 15 秒心跳，不订阅或转发全局 Observer、Telemetry、Notify。可显式指定 `topics=receipt` 接收 ComponentProbe 的四阶段回执，或 `topics=business` 接收 web.event 的业务通知。其他内部查询/操作回执不进入广播，完整结果继续经原 HTTP 请求或 handler-result 返回。域装配未开启全局观察时计数字段为 null，页面不展示伪造的零计数。

事件和日志 SSE 复用同一出口：每事件只序列化一次，无收件人不序列化；不建立待发送事件队列。单帧及待写合计上限 256 KiB，socket 拥塞或写入故障时立即断开该客户端，释放连接与定时器，不影响其他连接及 SDK 消息处理。实时副本允许缺口；浏览器 EventSource 自动重连，持久日志继续通过原历史查询读取，业务 RPC 结果与持久日志入库不受此实时出口策略影响。
