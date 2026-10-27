# 开发维护页面

入口 `/maintenance`，在正式导航中常驻。系统总览保留业务统计；原域装配组件及其内核生命周期控制完整迁到开发维护页。

依据 `/home/Architecture/atelier-kernel-process-reaping/docs/OBSERVATION_USAGE.md`，Web 只使用当前安装的官方 SDK：

| 页面能力 | SDK 与 Web 入口 |
| --- | --- |
| 消息统计 | `onObservation` → 按 `Sent` 和唯一 `message_id` 聚合每秒发送量 → 独立 `/api/maintenance/stream` SSE |
| 近期消息查询 | `observer.query` → `/api/maintenance/observations` |
| 当前活动进度 | `logger.queryProgress` → `/api/maintenance/progress`；之后由 `onLog` 更新 |
| 遥测指标 | `onTelemetry` → SSE 展示窗口 |
| 通知与告警 | `onNotify` → SSE 展示窗口 |

近期查询接受 `message_id`、`target`、`source_domain`、`limit`（1–500，默认 100）。不提供逻辑 ID 查询、账本历史、通知已读/确认、告警阈值或系统硬件指标采集。

页面展示统计面板，不逐条刷出原始事件。消息速率只统计 `Sent` 阶段，并按来源域和消息 ID 去重，避免把一条消息的多个生命周期阶段重复计数；图表为最近 60 秒的一秒时间桶。生命周期统计仍按有限消息窗口中每条消息的最新阶段汇总。`logical_id` 不作为消息查询条件。域状态事件不混入消息链路。进度按 `source_domain + key` 更新，`done` 只用于移除终态，不据此推断成功。

消息类型构成也按唯一 `message_id` 汇总：`Ping` 由目标地址以 `.ping` 结尾识别（实际 `message_type` 常为 `Ephemeral`），`QueryHandlers` 按原始消息类型识别；其余 `kernel.*` 归为内核调用，其他域目标归为业务调用，无法识别目标的归为其他。比例只代表当前有界实时窗口。

Web 为消息、遥测、通知和活动进度分别保留有数量/字节上限的展示窗口；速率去重窗口最多保留 20,000 个消息 ID、1,200 个来源/秒桶。单次快照小于 SSE 单帧限制；过大的详情明确标记截断。250ms 定时器只合并视图推送，不向内核发起查询，不作为轮询恢复机制。重连获取当前 Web 窗口；这些普通观察流没有可靠重放或最终状态镜像保证。活动进度在首次连接/重连时读取一次，并保留查询期间更新或终止的实时记录。

通用展示组件 `MaintenanceObservations` 已从 `src/library.js` 导出，数据获取由页面 hook 负责。观察 SSE 与现有 runtime/receipt/business 通道隔离。

域在线状态直接由 `DomainStateSnapshot` 更新。`/api/assembly` 的 Runtime 路由与进程元数据在 Web 内存中缓存；并发读取合并为一次 `kernel.runtime` 查询，只有完整域状态快照反映出域拓扑/实例/状态变化、生命周期操作成功或用户手动调用 `POST /api/assembly/refresh` 时才失效缓存。普通 `GET /api/assembly` 始终只读缓存（包括旧页面携带的查询参数），定时访问不会触发 Runtime 查询，也不对每个域扇出 `*.ping`。管线注册表、日志状态和普通设置/任务创建 API 复用域状态快照，不在每次请求时重复查询 Runtime。Web 保留每 30 秒向固定上游 `pipelines.ping` 的单次声明恢复探测；首页任务统计保留单次 `scheduler.ping` 就绪预检，它只在统计加载/手动刷新前调用，不是后台域状态轮询。

验证：

```sh
node --test tests/maintenance.test.mjs tests/maintenance-runtime.test.mjs tests/library.test.mjs tests/ui-boundaries.test.mjs tests/navigation.test.mjs tests/sse-channel.test.mjs
npm run build
```

`maintenance-runtime` 使用独立临时数据库、端口和测试域，通过真实内核、官方 SDK、HTTP 和 SSE 验证消息观察、进度、遥测与通知，不修改现有业务域。
