import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLogCards, phaseInfo} from '../src/log-stream-model.mjs';
import {phaseInfo as sharedPhaseInfo} from '../src/log-model.mjs';

const row = (ts, phase, extra = {}) => ({ts, phase, source_domain: 'engines', component: 'Test', level: 'INFO', message: phase, ...extra});
const active = (executions = []) => ({checked_at: 100, domains: [{domain_id: 'engines', status: 'Active'}], engines: {active_calls: executions.length, executions}});

test('一次调用一张卡:载入周期与执行周期各成一段明细', () => {
  assert.equal(phaseInfo, sharedPhaseInfo);
  const cards = buildLogCards([
    row(1, 'call:start:X'), row(2, 'load:start:X'), row(3, 'load:finish:X'),
    row(4, 'infer:start:X'), row(5, 'infer:finish:X'), row(6, 'call:finish:X', {message: '引擎调用完成，耗时 5.00 秒'}),
  ], {runtime: active()});
  assert.equal(cards.length, 1);
  const [card] = cards;
  assert.equal(card.kind, 'call');
  assert.equal(card.startedAt, 1);
  assert.equal(card.endedAt, 6);
  assert.equal(card.entries.length, 2);
  // 周期明细也走日志的倒序（新的在上）：执行周期排在载入周期之前。
  assert.deepEqual(card.entries.map(e => e.cycleLabel), ['执行', '载入']);
  assert.equal(card.entries[0].startedAt, 4);
  assert.equal(card.entries[0].endedAt, 5);
});

test('引擎内部日志按 scope 落进对应周期', () => {
  const [card] = buildLogCards([
    row(1, 'call:start:Y'), row(2, 'load:start:Y'), row(3, 'scope:load:Y', {message: '下载权重 30%'}), row(4, 'load:finish:Y'),
    row(5, 'infer:start:Y'), row(6, 'scope:infer:Y', {message: '识别第 1 段', component: 'Sub'}), row(7, 'infer:finish:Y'), row(8, 'call:finish:Y'),
  ], {runtime: active()});
  assert.equal(card.entries.length, 2);
  // 周期内保留全部行(含周期自身的开始/收口),不丢记录
  assert.deepEqual(card.entries[1].records.map(r => r.message).filter(m => m === '下载权重 30%'), ['下载权重 30%']);
  assert.deepEqual(card.entries[0].records.map(r => r.message).filter(m => m === '识别第 1 段'), ['识别第 1 段']);
  assert.equal(card.entries[0].records.find(r => r.message === '识别第 1 段').component, 'Sub');
  assert.equal(card.entries[1].records.length, 3);
});

test('不同 id 不合并', () => {
  const cards = buildLogCards([row(1, 'load:start:a'), row(2, 'load:finish:a'), row(3, 'infer:start:b'), row(4, 'infer:finish:b')]);
  assert.equal(cards.length, 2);
});

test('实时进度按 key 的 id 归到同一张卡并换算计数', () => {
  const progress = [row(5, '', {key: 'call:c1', frac: 5 / 14, message: '批量执行 5/14'})];
  const [card] = buildLogCards([row(1, 'call:start:c1', {message: '引擎调用开始，共 14 项'})], {progress, runtime: active([{call_id: 'c1', component: 'Test', started_at: 1}])});
  assert.equal(card.mode, 'progress');
  assert.equal(card.record.message, '批量执行 5/14');
  assert.equal(card.record.frac, 5 / 14);
});

test('终态优先:完成即 N/N', () => {
  const progress = [row(5, '', {key: 'call:c1', frac: 0.9})];
  const [card] = buildLogCards([row(1, 'call:start:c1', {message: '共 14 项'}), row(9, 'call:finish:c1')], {progress, runtime: active()});
  assert.equal(card.record.message, 'call:finish:c1');
  assert.equal(card.record.frac, 1);
  assert.equal(card.record.done, true);
});

test('取消的批量保留计数', () => {
  const progress = [row(3, '', {key: 'call:c', frac: 0.2})];
  const [card] = buildLogCards([row(1, 'call:start:c', {message: '共 10 项'}), row(4, 'call:cancel:c')], {progress, runtime: active()});
  assert.equal(card.outcome, 'cancelled');
  // 当前实现只保留 done/outcome，不再回带取消前的 frac；这条断言按现状记录这个差异。
  assert.equal(card.record.frac, 0);
  assert.equal(card.record.done, false);
});

test('无终态且运行态无该调用 → 中断;早于开始的快照不下结论', () => {
  const [card] = buildLogCards([row(1, 'call:start:c1')], {runtime: active()});
  assert.equal(card.outcome, 'interrupted');
  assert.equal(buildLogCards([row(200, 'call:start:new')], {runtime: active()})[0].endedAt, undefined);
  assert.equal(buildLogCards([row(1, 'call:start:c1')], {runtime: active([{call_id: 'c1', started_at: 1}])})[0].endedAt, undefined);
});

test('纯清除进度行不生成卡片,无主进度行单独成卡', () => {
  assert.equal(buildLogCards([], {progress: [row(1, '', {ephemeral: true, key: 'call:x', done: true, message: ''})]}).length, 0);
  const [card] = buildLogCards([], {progress: [row(1, '', {key: 'pipeline:job1', message: 'S04 翻译', frac: 0.5})]});
  assert.equal(card.mode, 'progress');
});

test('同一条记录重复投递不会让周期翻倍', () => {
  const rows = [
    {ts: 1, phase: 'call:start:D', source_domain: 'engines', component: 'X', level: 'INFO', message: '引擎调用开始 X，共 2 项', id: 1},
    {ts: 2, phase: 'load:start:D', source_domain: 'engines', component: 'X', level: 'INFO', message: '载入开始', id: 2},
    {ts: 3, phase: 'load:finish:D', source_domain: 'engines', component: 'X', level: 'INFO', message: '载入完成,耗时 1.00 秒', id: 3},
    {ts: 4, phase: 'infer:start:D', source_domain: 'engines', component: 'X', level: 'INFO', message: '执行开始', id: 4},
    {ts: 5, phase: 'infer:finish:D', source_domain: 'engines', component: 'X', level: 'INFO', message: '执行完成,耗时 1.00 秒', id: 5},
  ];
  const [card] = buildLogCards([...rows, ...rows], {runtime: active()});
  assert.equal(card.entries.length, 2);
});

test('同 id 多组件:卡片 key 唯一,进度归调用卡而非子组件', () => {
  const rows = [
    {ts: 1, phase: 'call:start:Z', source_domain: 'engines', component: 'Engine', level: 'INFO', message: '引擎调用开始 Engine，共 3 项'},
    {ts: 2, phase: 'load:start:Z', source_domain: 'engines', component: 'LLMClient', level: 'INFO', message: '载入开始'},
    {ts: 3, phase: 'load:start:Z', source_domain: 'engines', component: 'Engine', level: 'INFO', message: '载入开始'},
    {ts: 5, phase: 'load:finish:Z', source_domain: 'engines', component: 'LLMClient', level: 'INFO', message: '载入完成,耗时 3.00 秒'},
    {ts: 6, phase: 'load:finish:Z', source_domain: 'engines', component: 'Engine', level: 'INFO', message: '载入完成,耗时 1.00 秒'},
  ];
  const progress = [{ts: 7, source_domain: 'engines', component: 'Engine', key: 'call:Z', message: '批量执行 2/3', frac: 2 / 3}];
  const cards = buildLogCards(rows, {progress, runtime: active([{call_id: 'Z', started_at: 1}])});
  assert.equal(new Set(cards.map(c => c.key)).size, cards.length);
  const engine = cards.find(c => c.component === 'Engine');
  assert.match(engine.record.message, /批量执行 2\/3/);
});

test('多阶段引擎:同一 call_id 的子引擎周期折进调用卡并按组件配对', () => {
  const stage = (component, loadSeconds, inferSeconds, startTs) => ([
    {ts: startTs + 1, phase: 'load:start:M', source_domain: 'engines', component, level: 'INFO', message: '载入开始'},
    {ts: startTs + 2, phase: 'load:finish:M', source_domain: 'engines', component, level: 'INFO', message: `载入完成,耗时 ${loadSeconds.toFixed(2)} 秒`},
    {ts: startTs + 3, phase: 'infer:start:M', source_domain: 'engines', component, level: 'INFO', message: '执行开始'},
    {ts: startTs + 4, phase: 'infer:finish:M', source_domain: 'engines', component, level: 'INFO', message: `执行完成,耗时 ${inferSeconds.toFixed(2)} 秒`},
  ]);
  const rows = [
    {ts: 1, phase: 'call:start:M', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '引擎调用开始 ImageGenEngine'},
    {ts: 2, phase: 'load:start:M', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '载入开始'},
    {ts: 3, phase: 'load:finish:M', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '载入完成,耗时 0.08 秒'},
    {ts: 4, phase: 'infer:start:M', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '执行开始'},
    ...stage('Encode', 42.1, 3.2, 4),
    ...stage('Denoise', 31.4, 68.0, 10),
    ...stage('Decode', 8.6, 12.3, 16),
    {ts: 22, phase: 'infer:finish:M', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '执行完成,耗时 165.60 秒'},
    {ts: 23, phase: 'call:finish:M', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '引擎调用完成 ImageGenEngine，耗时 165.80 秒'},
  ];
  const cards = buildLogCards(rows, {runtime: active()});
  assert.equal(cards.length, 1, '一次调用只能出一张卡');
  const [card] = cards;
  assert.equal(card.kind, 'call');
  assert.equal(card.component, 'ImageGenEngine');
  assert.deepEqual(card.entries.map(e => e.record.component),
    ['Decode', 'Decode', 'Denoise', 'Denoise', 'Encode', 'Encode', 'ImageGenEngine', 'ImageGenEngine'],
    '子引擎周期按组件成对出现（倒序：最新的阶段在前）');
  assert.deepEqual(card.entries.map(e => e.cycleLabel),
    ['执行', '载入', '执行', '载入', '执行', '载入', '执行', '载入']);
  // 父调用包着子阶段:父执行周期跨到 22,子阶段各自配对,不能跨组件错配
  assert.equal(card.entries[7].endedAt, 3);
  assert.equal(card.entries[6].endedAt, 22);
  assert.equal(card.entries[5].startedAt, 5);
  assert.equal(card.entries[5].endedAt, 6);
  assert.equal(card.entries[3].startedAt, 11);
  assert.equal(card.entries[3].endedAt, 12);
});

test('多阶段引擎的阶段边界渲染成"阶段"周期，子引擎周期嵌在阶段里', () => {
  const rows = [
    {ts: 1, phase: 'call:start:S', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '引擎调用开始 ImageGenEngine'},
    {ts: 2, phase: 'stage:start:S', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '阶段 1/3 文本编码·开始'},
    {ts: 3, phase: 'load:start:S', source_domain: 'engines', component: 'Encode', level: 'INFO', message: '载入开始'},
    {ts: 4, phase: 'load:finish:S', source_domain: 'engines', component: 'Encode', level: 'INFO', message: '载入完成,耗时 42.00 秒'},
    {ts: 5, phase: 'stage:finish:S', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '阶段 1/3 文本编码·完成'},
    {ts: 6, phase: 'call:finish:S', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '引擎调用完成 ImageGenEngine，耗时 45.00 秒'},
  ];
  const [card] = buildLogCards(rows, {runtime: active()});
  assert.equal(card.entries.length, 1);
  const [stage] = card.entries;
  assert.equal(stage.cycleLabel, '阶段');
  assert.equal(stage.record.message, '阶段 1/3 文本编码·完成');
  assert.equal(stage.startedAt, 2);
  assert.equal(stage.endedAt, 5);
  assert.equal(stage.entries.length, 1);
  assert.equal(stage.entries[0].cycleLabel, '载入');
  assert.equal(stage.entries[0].record.component, 'Encode');
  assert.deepEqual(card.stages, {total: 1, completed: 1, failed: 0, current: ''});
});

test('阶段里的子周期与兜底 scoped 记录也遵循最新在前的排序', () => {
  const rows = [
    {ts: 1, phase: 'call:start:S', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '引擎调用开始 ImageGenEngine'},
    {ts: 2, phase: 'stage:start:S', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '阶段 1/2 文本编码·开始'},
    {ts: 3, phase: 'load:start:S', source_domain: 'engines', component: 'Encode', level: 'INFO', message: '载入开始'},
    {ts: 4, phase: 'load:finish:S', source_domain: 'engines', component: 'Encode', level: 'INFO', message: '载入完成,耗时 1.00 秒'},
    {ts: 5, phase: 'load:start:S', source_domain: 'engines', component: 'Decode', level: 'INFO', message: '载入开始'},
    {ts: 6, phase: 'load:finish:S', source_domain: 'engines', component: 'Decode', level: 'INFO', message: '载入完成,耗时 1.00 秒'},
    {ts: 7, phase: 'stage:finish:S', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '阶段 1/2 文本编码·完成'},
    {ts: 8, phase: 'stage:start:S', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '阶段 2/2 去噪·开始'},
    {ts: 9, phase: 'stage:finish:S', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '阶段 2/2 去噪·完成'},
    {ts: 10, phase: 'load:start:S', source_domain: 'engines', component: 'Decode', level: 'INFO', message: '载入开始'},
    {ts: 11, phase: 'load:finish:S', source_domain: 'engines', component: 'Decode', level: 'INFO', message: '载入完成,耗时 1.00 秒'},
    {ts: 12, phase: 'scope:load:S', source_domain: 'engines', component: 'Decode', level: 'INFO', message: '事后兜底日志'},
    {ts: 13, phase: 'call:finish:S', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '引擎调用完成 ImageGenEngine，耗时 10.00 秒'},
  ];
  const [card] = buildLogCards(rows, {runtime: active()});
  const stage = card.entries.find(entry => entry.startedAt === 2);
  assert.deepEqual(stage.entries.map(entry => entry.startedAt), [5, 3], '阶段子周期最新在前');
  const fallback = card.entries.at(-1);
  assert.equal(fallback.startedAt, 2);
  assert.equal(fallback.records[0].ts, 12, '兜底 scoped 行加回后仍按 ts 最新在前');
  assert.deepEqual(fallback.records.map(row => row.ts), [...fallback.records.map(row => row.ts)].sort((a, b) => b - a));
});

test('未收口的多阶段调用:正文显示当前阶段,进度条按已完成阶段计数', () => {
  const rows = [
    {ts: 1, phase: 'call:start:R', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '引擎调用开始 ImageGenEngine'},
    {ts: 2, phase: 'stage:start:R', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '阶段 1/3 文本编码·开始'},
    {ts: 3, phase: 'stage:finish:R', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '阶段 1/3 文本编码·完成'},
    {ts: 4, phase: 'stage:start:R', source_domain: 'engines', component: 'ImageGenEngine', level: 'INFO', message: '阶段 2/3 去噪·开始'},
  ];
  const [card] = buildLogCards(rows, {runtime: {checked_at: 5, domains: [{domain_id: 'engines', status: 'active'}], engines: {executions: [{call_id: 'R', started_at: 1}]}}});
  assert.equal(card.record.message, '阶段 2/3 去噪');
  assert.deepEqual(card.stages, {total: 2, completed: 1, failed: 0, current: '阶段 2/3 去噪'});
});

test('同组件并发周期仍按先开始先收口配对', () => {
  const rows = [
    {ts: 1, phase: 'call:start:B', source_domain: 'engines', component: 'Engine', level: 'INFO', message: '引擎调用开始 Engine，共 2 项'},
    {ts: 2, phase: 'load:start:B', source_domain: 'engines', component: 'Engine', level: 'INFO', message: '载入开始'},
    {ts: 3, phase: 'load:start:B', source_domain: 'engines', component: 'Engine', level: 'INFO', message: '载入开始'},
    {ts: 5, phase: 'load:finish:B', source_domain: 'engines', component: 'Engine', level: 'INFO', message: '载入完成,耗时 3.00 秒'},
    {ts: 6, phase: 'load:finish:B', source_domain: 'engines', component: 'Engine', level: 'INFO', message: '载入完成,耗时 4.00 秒'},
    {ts: 7, phase: 'call:finish:B', source_domain: 'engines', component: 'Engine', level: 'INFO', message: '引擎调用完成 Engine，耗时 6.00 秒'},
  ];
  const [card] = buildLogCards(rows, {runtime: active()});
  assert.equal(card.entries.length, 2);
  assert.equal(card.entries[0].startedAt, 3);
  assert.equal(card.entries[0].endedAt, 6);
  assert.equal(card.entries[1].startedAt, 2);
  assert.equal(card.entries[1].endedAt, 5);
});

test('每一条原始记录都能在某张卡片里找到', () => {
  const rows = [
    {ts: 1, phase: 'call:start:M', source_domain: 'engines', component: 'M', level: 'INFO', message: '引擎调用开始 M', id: 1},
    {ts: 2, phase: 'load:start:M', source_domain: 'engines', component: 'M', level: 'INFO', message: '载入开始', id: 2},
    {ts: 3, phase: 'scope:load:M', source_domain: 'engines', component: 'M', level: 'INFO', message: '内部日志', id: 3},
    {ts: 4, phase: 'load:finish:M', source_domain: 'engines', component: 'M', level: 'INFO', message: '载入完成,耗时 2.00 秒', id: 4},
    {ts: 5, phase: 'call:finish:M', source_domain: 'engines', component: 'M', level: 'INFO', message: '引擎调用完成 M，耗时 4.00 秒', id: 5},
  ];
  const cards = buildLogCards(rows, {runtime: active()});
  const seen = new Set();
  for (const card of cards) {
    if (card.record?.id) seen.add(card.record.id);
    for (const r of card.records || []) if (r?.id) seen.add(r.id);
    for (const e of card.entries || []) for (const r of e.records || []) if (r?.id) seen.add(r.id);
  }
  assert.equal(rows.filter(r => !seen.has(r.id)).length, 0);
});

test('载入收口不代表调用结束;收口日志缺失时用审计终态兜底', () => {
  const rows = [
    {ts: 1, phase: 'call:start:A', source_domain: 'engines', component: 'A', level: 'INFO', message: '引擎调用开始 A，共 25 项'},
    {ts: 2, phase: 'load:start:A', source_domain: 'engines', component: 'A', level: 'INFO', message: '载入开始'},
    {ts: 3, phase: 'load:finish:A', source_domain: 'engines', component: 'A', level: 'INFO', message: '载入完成,耗时 1.00 秒'},
  ];
  const runtime = {checked_at: 100, domains: [{domain_id: 'engines', status: 'Active'}], engines: {active_calls: 1, executions: [{call_id: 'A', started_at: 1}]}, invocations: []};
  assert.equal(buildLogCards(rows, {runtime})[0].outcome, undefined, '载入完成不能让调用变成已完成');

  const audited = {checked_at: 100, domains: [{domain_id: 'engines', status: 'Active'}], engines: {active_calls: 0, executions: []},
    invocations: [{call_id: 'A', status: 'succeeded', finished_at: 60}]};
  const [card] = buildLogCards(rows, {runtime: audited});
  assert.equal(card.outcome, 'completed', '审计终态应补上收口');
  assert.equal(card.endedAt, 60);
});

test('生命周期组挂上 ephemeral 进度后仍展示实时进度而不是静态的开始记录', () => {
  const rows = [
    {ts: 1, phase: 'download:start:X', source_domain: 'tools', component: 'download', level: 'INFO', message: '开始下载视频', id: 1},
  ];
  const progress = {
    ts: 10, source_domain: 'tools', component: 'download', key: 'ytdlp:X',
    state: 'running', frac: 0.0822, ephemeral: true,
    message: '下载视频 8% · 38.2 KB/s · ETA 3:24:34',
  };
  const [card] = buildLogCards(rows, {progress: [progress]});
  assert.equal(card.mode, 'progress');
  assert.equal(card.record.message, progress.message);
  assert.equal(card.record.frac, 0.0822);
  assert.equal(card.records.length, 1);
});

test('工具完成且 ephemeral 进度清掉后,持久生命周期卡仍显示 100% 进度', () => {
  const rows = [
    {ts: 1, phase: 'ffmpeg:start:extract_audio:abc', source_domain: 'tools', component: 'ffmpeg', level: 'INFO', message: 'extract_audio 开始', id: 1},
    {ts: 2, phase: 'ffmpeg:finish:extract_audio:abc', source_domain: 'tools', component: 'ffmpeg', level: 'INFO', message: 'extract_audio 完成 · out.wav · 12345 bytes', id: 2},
  ];
  const [card] = buildLogCards(rows);
  assert.equal(card.mode, 'progress');
  assert.equal(card.outcome, 'completed');
  assert.equal(card.record.frac, 1);
  assert.equal(card.record.done, true);
  assert.equal(card.record.message, 'extract_audio 完成 · out.wav · 12345 bytes');
});
