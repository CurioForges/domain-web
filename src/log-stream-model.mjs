import {logKey, filterLogs, phaseInfo} from './log-model.mjs';
import {logCardMode} from './log-card-model.mjs';
export {phaseInfo} from './log-model.mjs';

/**
 * 日志聚合的唯一规则（一次引擎调用 = 一张卡片）：
 *
 *   调用 (call:<id>) ── 载入周期 (load:start … load:finish) ── 周期内的日志行
 *                    └─ 执行周期 (infer:start … infer:finish) ── 周期内的日志行
 *
 * - 同一 `source_domain` + `<id>` 的所有行归到同一张卡，**不按组件拆卡**：
 *   多阶段引擎（ImageGen/UITars/Cover）在同一个 call_id 下顺序加载多个子引擎，
 *   各子引擎的载入/执行周期作为子卡挂在调用卡下，标题仍显示各自的 component；
 * - 带 `phase="<kind>:<status>:<id>"` 的日志按 id 归属到同一张调用卡；
 * - 引擎内部步骤期间打印的日志带 `phase="scope:<kind>:<id>"`，按时间落进同类周期；
 * - 实时进度按 key 里的 `<id>` 归到同一张卡；
 * - 没有 id 的日志各自成卡。
 */
const SCOPE = /^scope:([A-Za-z_]+):(.+)$/;
const rowIdentity = row => row.id != null ? `id:${row.id}` : `live:${row.stream_key ?? `${row.ts}:${row.phase}:${row.message}`}`;
// 所有层级共用同一个「最新在前」的排序：原始记录看 ts，周期/子层看 startedAt。
const newestRecordFirst = (a, b) => b.ts - a.ts;
const newestCycleFirst = (a, b) => b.startedAt - a.startedAt;

// 旧版会话/进程内部日志没有 call_id，或使用了 session:load/unload 的非法状态；
// 这些是历史 hub_logs 里的孤儿行，不能在现代卡片语法里配对，直接不作为卡片输入。
const LEGACY_ENGINE_GAP = /^(?:load|infer|stage):(?:start|finish|fail|cancel|interrupted)$/;
function isLegacyEngineGap(row) {
  if (row?.source_domain !== 'engines') return false;
  const phase = String(row.phase || '');
  return phase.startsWith('session:') || LEGACY_ENGINE_GAP.test(phase);
}

export function buildLogCards(rows, {progress = [], runtime = null, filters = {}} = {}) {
  const groups = new Map();
  const plain = [];
  const scoped = [];
  const seen = new Set();

  for (const row of [...rows].filter(row => !isLegacyEngineGap(row)).sort((a, b) => a.ts - b.ts || (a.id || 0) - (b.id || 0))) {
    // 同一条记录可能被实时流与历史页各送一次;重复会让周期数翻倍,这里按身份去重。
    const identity = rowIdentity(row);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const scopedMatch = SCOPE.exec(String(row.phase || ''));
    if (scopedMatch) { scoped.push({row, kind: scopedMatch[1], id: scopedMatch[2]}); continue; }
    const phase = phaseInfo(row.phase);
    if (!phase || !phase.id) { plain.push(row); continue; }
    // 同一 id 只建一张卡:多阶段引擎的子组件共用调用 id,组件差异留给子卡标题表达。
    const key = `${row.source_domain}\u0000${phase.id}`;
    let group = groups.get(key);
    if (!group) {
      group = {key, id: phase.id, domain: row.source_domain, component: row.component, kind: phase.kind, rows: [], scoped: [], loose: [], startedAt: row.ts};
      groups.set(key, group);
    }
    group.rows.push(row);
    if (phase.kind === 'call') {   // 调用边界优先,避免窗口截断时被周期行误判
      group.kind = 'call';
      group.component = row.component;   // 卡片标题用调用自身的组件,而不是先到的子组件
    }
    // 只有调用自身的边界行才决定"这次调用是否结束";周期(load/infer)的收口行不代表调用结束。
    if (phase.kind === group.kind) {
      if (phase.status === 'start') group.startedAt = Math.min(group.startedAt, row.ts);
      else { group.endedAt = row.ts; group.outcome = phase.status === 'finish' ? 'completed' : phase.status === 'cancel' ? 'cancelled' : 'failed'; }
    }
  }

  // 每个 (域, id) 只有一个组:子组件与调用本体同组,组件差异由各周期的 record.component 表达。
  const groupFor = (id, domain) => [...groups.values()].find(g => g.id === id && g.domain === domain);

  // 内部步骤的日志按 id + 域归到调用组（组件可以不同，例如引擎调用上游的 LLMClient）。
  for (const entry of scoped) {
    const group = groupFor(entry.id, entry.row.source_domain, entry.row.component);
    if (group) group.scoped.push(entry); else plain.push(entry.row);
  }

  const looseProgress = [];
  for (const row of progress) {
    const match = /^[A-Za-z_]+:(.+)$/.exec(String(row.key || ''));
    const group = match ? groupFor(match[1], row.source_domain, row.component) : null;
    if (group) { group.progress = row; continue; }
    looseProgress.push(row);
  }

  const items = [];
  const checkedAt = runtime?.checked_at;

  for (const group of groups.values()) {
    // 用调用边界行作正文/项数的来源:窗口截断时 rows[0] 可能是载入行,不能拿它冒充调用开始。
    const callStart = group.rows.find(r => { const p = phaseInfo(r.phase); return p && p.kind === group.kind && p.status === 'start'; }) || group.rows[0];
    const startRow = callStart;
    const startMessage = callStart?.message ?? '';
    const total = Number((startMessage.match(/共\s*(\d+)\s*项/) || [])[1]) || 1;
    const isBatch = total > 1;
    const fromProgress = isBatch && Number.isFinite(group.progress?.frac) ? Math.round(group.progress.frac * total) : null;
    const completed = group.outcome === 'completed' ? total : fromProgress;
    // 单次调用的正文:收口后用收口消息,未收口用开始消息(不能拿载入周期的收口行冒充调用结果)。
    const ownFinish = group.rows.find(r => { const p = phaseInfo(r.phase); return p && p.kind === group.kind && p.status !== 'start'; });
    // 批量卡是进度卡(没有计时器),收口后把总耗时并进正文,便于一眼看到这次调用花了多久。
    const elapsed = ownFinish ? (String(ownFinish.message || '').match(/耗时\s*([\d.]+)\s*秒/) || [])[1] : null;
    // 计时器以引擎自己报的耗时为锚:收口行是 finished_at 之后才写的,直接拿两条日志的 ts 相减
    // 会把落库延迟也算进去(例:计时 8.93 秒 vs 正文 8.65 秒)。
    const cardStartedAt = Number.isFinite(Number(elapsed)) && ownFinish
      ? ownFinish.ts - Number(elapsed) : group.startedAt;
    const message = isBatch
      ? `${Number.isFinite(completed) ? completed : 0} / ${total} 项${elapsed ? ` · ${elapsed} 秒` : ''}`
      : (ownFinish?.message || startMessage);

    // 每一对 start/finish 是一个周期。同类周期会并发(例如双卡各载入一次、批量推理多项并行),
    // 所以按“(种类, 组件) 内先开始先收口”(FIFO)配对:不同组件的载入/执行互相嵌套
    // (多阶段引擎的父调用包着子引擎),不能跨组件配对。
    const cycles = [];
    const openCycles = new Map();
    for (const row of group.rows) {
      const phase = phaseInfo(row.phase);
      if (!phase || phase.kind === group.kind) continue;
      const slot = `${phase.kind}\u0000${row.component}`;
      if (!openCycles.has(slot)) openCycles.set(slot, []);
      const queue = openCycles.get(slot);
      if (phase.status === 'start') {
        const cycle = {kind: phase.kind, start: row, end: null, rows: [row]};
        queue.push(cycle);
        cycles.push(cycle);
      } else {
        const cycle = queue.shift();
        if (cycle) { cycle.end = row; cycle.rows.push(row); }
        else cycles.push({kind: phase.kind, start: row, end: row, rows: [row]});
      }
    }
    for (const entry of group.scoped) {
      const row = entry.row;
      const cycle = cycles.find(c => c.kind === entry.kind && row.ts >= c.start.ts && row.ts <= (c.end?.ts ?? Infinity));
      (cycle ? cycle.rows : group.loose).push(row);
    }
    // 阶段周期(多阶段引擎显式打的 stage 边界):把落在阶段时间窗内的子周期挂成它的子卡,
    // 顶层只留父调用的载入/执行与各阶段本身,避免"阶段完成"排在它自己的工作之前。
    const stageCycles = cycles.filter(c => c.kind === 'stage');
    if (stageCycles.length) {
      for (const stage of stageCycles) {
        stage.children = cycles.filter(c => c !== stage && c.kind !== 'stage'
          && c.start.ts >= stage.start.ts && c.start.ts <= (stage.end?.ts ?? Infinity));
      }
      const nestedCycles = new Set(stageCycles.flatMap(s => s.children || []));
      cycles.splice(0, cycles.length, ...cycles.filter(c => !nestedCycles.has(c)));
    }
    const KIND_LABEL = {load: '载入', infer: '执行', tool: '工具', download: '下载', stage: '阶段'};
    // 多阶段调用的阶段进度:总数/已完成/失败/当前阶段。外层的生命周期卡据此显示进度条。
    const stages = stageCycles.length ? {
      total: stageCycles.length,
      completed: stageCycles.filter(c => c.end && !String(c.end.phase).includes(':fail:')).length,
      failed: stageCycles.filter(c => c.end && String(c.end.phase).includes(':fail:')).length,
      current: (stageCycles.find(c => !c.end)?.start.message || '').replace(/·开始$/, ''),
    } : null;
    // 多阶段调用尚未收口时,正文直接显示当前阶段,进度条给出已完成阶段数。
    const runningStage = stages?.current && group.endedAt == null ? stages.current : null;
    const entryFor = cycle => ({
      key: `cycle:${group.domain}:${group.id}:${cycle.kind}:${cycle.start.ts}`,
      cycle: true,
      cycleLabel: KIND_LABEL[cycle.kind] || cycle.kind,
      // LogCard 读的是 displayMode;传 lifecycle 才会按生命周期卡渲染(带计时/开始-结束徽章)。
      mode: 'lifecycle',
      displayMode: 'lifecycle',
      // 保留阶段名(load:start / infer:start)让徽章按“开始/进行中”显示;不带调用 id,避免噪声。
      record: {...cycle.start, phase: `${cycle.kind}:start`, message: cycle.end?.message || cycle.start.message},
      startedAt: cycle.start.ts,
      endedAt: cycle.end?.ts,
      outcome: cycle.end ? (String(cycle.end.phase).includes(':fail:') ? 'failed' : 'completed') : undefined,
      // 周期内所有日志行都保留在这个周期下(含周期自身的开始/收口行),不静默丢弃任何记录。
      records: [...new Set(cycle.rows)].sort(newestRecordFirst),
      ...((cycle.children || []).length ? {entries: cycle.children.map(entryFor).sort(newestCycleFirst)} : {}),
    });
    const entries = cycles.map(entryFor).sort(newestCycleFirst);

    if (entries.length && group.loose.length) {
      const oldest = entries[entries.length - 1];
      oldest.records = [...oldest.records, ...group.loose].sort(newestRecordFirst);
    }
    // 中断判定:只作为"进程被强杀、永远不会来收口行"的兜底。
    // 运行态快照本身最多 15s 才刷新一次,所以必须等这次调用**安静了足够久**才下结论,
    // 否则刚启动的调用会被旧快照误判成已中断。
    let { endedAt, outcome } = group;
    const audit = (runtime?.invocations || []).find(r => r.call_id === group.id);
    // 收口日志可能还在更早的页里没加载;审计记录有权威终态时以它为准,避免误判"已中断"。
    if (endedAt == null && audit && Number.isFinite(audit.finished_at)) {
      endedAt = audit.finished_at;
      outcome = audit.status === 'succeeded' ? 'completed' : audit.status === 'cancelled' ? 'cancelled' : 'failed';
    }
    const lastRowTs = group.rows.reduce((max, row) => Math.max(max, row.ts), group.startedAt ?? 0);
    if (endedAt == null && checkedAt != null && checkedAt - lastRowTs >= 20 && checkedAt >= group.startedAt) {
      const domainState = runtime?.domains?.find(d => d.domain_id === group.domain);
      const executions = runtime?.engines?.executions;
      const running = group.domain === 'engines' && Array.isArray(executions)
        ? executions.some(e => e.call_id === group.id)
        : String(domainState?.status || '').toLowerCase() === 'active';
      if (!running) { endedAt = checkedAt; outcome = 'interrupted'; }
    }

    // 调用自身的边界行(开始/收口):卡片正文已概括,但原始记录仍保留在卡片下,不丢行。
    const boundaryRows = group.rows.filter(r => phaseInfo(r.phase)?.kind === group.kind);
    const cardRecords = [...boundaryRows, ...group.loose].sort(newestRecordFirst);

    const engineCall = group.domain === 'engines' && group.kind === 'call';
    const pipelineCall = group.domain === 'pipelines' && group.kind === 'call';
    const hasGroupProgress = !!group.progress;
    // 工具任务完成后 ephemeral 进度会从 queryProgress 清掉；后台只有
    // ffmpeg:start/finish（或 download:start/finish）生命周期行。完成后必须是 100%，
    // 不能因此退回无进度条的 lifecycle 外观。
    const completedToolProgress = group.domain === 'tools' && !hasGroupProgress
      && outcome === 'completed' && ['ffmpeg', 'download'].includes(group.kind);
    const showsProgress = engineCall || pipelineCall || hasGroupProgress || completedToolProgress;
    const doneMatch = String(ownFinish?.message || '').match(/完成\s*(\d+)\s*\/\s*(\d+)\s*项/);
    const durableTotal = doneMatch ? Number(doneMatch[2]) : total;
    const engineTotal = Number.isFinite(durableTotal) && durableTotal > 0 ? durableTotal : total;
    const progressEnded = group.progress && (
      ['completed', 'failed', 'cancelled'].includes(String(group.progress.state))
      || group.progress.done || group.progress.failed || group.progress.cancelled);
    // 已结束的调用只有在进度行也是终态时才采信它；否则用持久 finish 行，避免回放里的旧 queued 行覆盖。
    const progressTrusted = !!group.progress && (endedAt == null || progressEnded);
    const engineDone = progressTrusted && Number.isFinite(Number(group.progress?.frac))
      ? Math.round(Number(group.progress.frac) * engineTotal)
      : (doneMatch ? Number(doneMatch[1]) : (outcome === 'completed' ? engineTotal : 0));
    const engineState = outcome === 'completed' ? 'completed'
      : outcome === 'failed' ? 'failed'
      : outcome === 'cancelled' ? 'cancelled'
      : outcome === 'interrupted' ? 'interrupted' : undefined;

    items.push({
      // 同域同 id 可能有多个组件(引擎 + 子组件),key 必须带组件,否则 React 会撞 key。
      key: `${group.kind}:${group.domain}:${group.component}:${group.id}`,
      kind: group.kind,
      id: group.id,
      domain: group.domain,
      component: group.component,
      startedAt: cardStartedAt,
      endedAt,
      outcome,
      // 引擎调用与管线执行统一用进度卡：运行中显示进度，收口后显示绿色已完成/红色已失败。
      mode: showsProgress ? 'progress' : ((isBatch && endedAt == null) ? 'progress' : 'lifecycle'),
      entries: entries.length ? entries : undefined,
      records: cardRecords,
      record: engineCall ? {
        ...startRow,
        phase: '',
        key: `call:${group.id}`,
        ephemeral: true,
        frac: engineTotal > 0 ? Math.max(0, Math.min(1, engineDone / engineTotal)) : 0,
        done: engineState === 'completed',
        cancelled: engineState === 'cancelled',
        failed: engineState === 'failed',
        interrupted: engineState === 'interrupted',
        message: (progressTrusted ? group.progress?.message : null) || runningStage || ownFinish?.message || message,
      } : (pipelineCall || hasGroupProgress || completedToolProgress) ? {
        ...startRow,
        phase: '',
        key: pipelineCall ? `pipeline:${group.id}` : `progress:${group.id}`,
        ephemeral: true,
        frac: progressTrusted && Number.isFinite(Number(group.progress?.frac))
          ? Math.max(0, Math.min(1, Number(group.progress.frac)))
          : (engineState === 'completed' ? 1 : engineState ? 0 : undefined),
        done: engineState === 'completed',
        cancelled: engineState === 'cancelled',
        failed: engineState === 'failed',
        interrupted: engineState === 'interrupted',
        message: (progressTrusted ? group.progress?.message : null) || ownFinish?.message || startMessage,
      } : {
        ...startRow,
        phase: '',   // 卡片已用标题/正文概括,不再把内部调用 id 显示成 phase 行
        key: (isBatch && endedAt == null) ? `call:${group.id}` : undefined,
        ephemeral: isBatch && endedAt == null,
        frac: isBatch && Number.isFinite(completed) ? completed / total : undefined,
        done: isBatch && outcome === 'completed',
        cancelled: isBatch && outcome === 'cancelled',
        failed: isBatch && outcome === 'failed',
        interrupted: isBatch && outcome === 'interrupted',
        message: runningStage || message,
      },
      stages,
    });
  }

  for (const row of plain) items.push({key: logKey(row), record: row, records: [row], mode: logCardMode(row)});
  for (const row of looseProgress) {
    if (row.done === true && !row.message && !Number.isFinite(row.frac)) continue;
    // 引擎内部只有全局 key 的临时进度（如 VAD 的 "vad"）不再单独成卡：引擎调用卡已统一展示计数/终态。
    if (row.source_domain === 'engines' && !String(row.key || '').includes(':')) continue;
    items.push({key: `progress:${row.source_domain}:${row.key}`, record: row, records: [row], mode: 'progress'});
  }

  // 排序只按"最近一条日志的时间",不做运行中置顶:
  // 置顶会让卡片在完成的一瞬间从顶部跳到历史位置(看起来像消失),也会打乱时间流。
  const lastActivity = item => {
    let ts = item.record?.ts ?? 0;
    for (const row of item.records || []) if (row?.ts > ts) ts = row.ts;
    for (const entry of item.entries || []) {
      if (entry.startedAt > ts) ts = entry.startedAt;
      if (entry.endedAt != null && entry.endedAt > ts) ts = entry.endedAt;
      for (const row of entry.records || []) if (row?.ts > ts) ts = row.ts;
    }
    return ts;
  };

  return items
    .filter(item => {
      const rows = [item.record, ...(item.records || [])];
      for (const entry of item.entries || []) rows.push(entry.record, ...(entry.records || []));
      return rows.some(row => row && filterLogs([row], filters).length);
    })
    .sort((a, b) => (lastActivity(b) - lastActivity(a)) || ((b.record?.ts ?? 0) - (a.record?.ts ?? 0)));
}
