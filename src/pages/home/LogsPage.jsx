import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Checkbox,
  DetailList,
  Drawer,
  Icon,
  Field,
  Input,
  LogCard,
  PageHeading,
  Panel,
  RuntimeNavigation,
  Select,
} from '../../library';
import { AtelierShell } from '../../shell/AtelierShell';
import { filterLogs, mergeLogs, updateProgress } from '../../log-model.mjs';
import { buildLogCards } from '../../log-stream-model.mjs';
import { VirtualLogList } from '../../composites/VirtualLogList';
import '../../styles/logs.css';

const HISTORY_PAGE_SIZE = 200;

function formatDate(timestamp) {
  const date = new Date(timestamp * 1000);
  return `${date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}.${String(date.getUTCMilliseconds()).padStart(3, '0')}`;
}

async function getJson(url, signal, timeoutMs = 12000) {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  } catch (error) {
    if (timedOut) throw new Error(`请求超时（${Math.ceil(timeoutMs / 1000)} 秒）：${url}`);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function sameRows(left, right) {
  return left.length === right.length && left.every((row, index) => row === right[index]);
}

export default function LogsPage() {
    const [rows, setRows] = useState([]);
  const [progress, setProgress] = useState([]);
  const [runtime, setRuntime] = useState(null);
  const [meta, setMeta] = useState(null);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [connection, setConnection] = useState('connecting');
  const [historyError, setHistoryError] = useState('');
  const [streamError, setStreamError] = useState('');
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [paused, setPaused] = useState(false);
  const [pending, setPending] = useState(0);
  const [followLatest, setFollowLatest] = useState(true);
  const [selected, setSelected] = useState(null);
  const [expanded, setExpanded] = useState(() => new Map());
  const filtersRef = useRef({ level: '', source: '', component: '', keyword: '' });
  const [source, setSource] = useState('');
  const [level, setLevel] = useState('');
  const [component, setComponent] = useState('');
  const [query, setQuery] = useState('');

  const records = useRef(new Map());
  const telemetry = useRef(new Map());
  const pausedRef = useRef(false);
  const historyRequest = useRef({ revision: 0, controller: null });
  const olderRequest = useRef({ controller: null, loading: false });
  const olderCursor = useRef(null);
  const olderPagesLoaded = useRef(false);
  const hasMoreRef = useRef(false);
  const progressRevision = useRef(0);
  const viewport = useRef(null);
  const programmaticScroll = useRef(false);

  useEffect(() => {
    document.title = 'Atelier — 运行日志';
  }, []);

  const merge = useCallback((incoming, origin) => {
    const result = mergeLogs(records.current, incoming, origin, Infinity);
    if (pausedRef.current) {
      if (origin === 'stream') setPending(count => count + incoming.length);
      return;
    }
    setRows(previous => sameRows(previous, result.rows) ? previous : result.rows);
  }, []);

  const buildLogParams = useCallback(extra => {
    const params = new URLSearchParams(extra);
    const { level, source, component } = filtersRef.current;
    if (level) params.set('level', level);
    if (source) params.set('source_domain', source);
    if (component) params.set('component', component);
    const { keyword } = filtersRef.current;
    if (keyword) params.set('keyword', keyword);
    return params;
  }, []);

  const loadHistory = useCallback(async () => {
    historyRequest.current.controller?.abort();
    const controller = new AbortController();
    const revision = ++historyRequest.current.revision;
    historyRequest.current.controller = controller;
    setLoading(true);
    const progressAtStart = progressRevision.current;
    try {
      const data = await getJson(`/api/logs?${buildLogParams({ limit: String(HISTORY_PAGE_SIZE) })}`, controller.signal);
      if (revision !== historyRequest.current.revision) return;
      merge(data.logs || [], 'history');
      if (!olderPagesLoaded.current) {
        olderCursor.current = data.meta?.next_before_id ?? null;
        hasMoreRef.current = !!data.meta?.has_more;
        setHasMoreHistory(hasMoreRef.current);
      }
      setMeta(data.meta || null);
      setUpdatedAt(Date.now() / 1000);
      setHistoryError('');
      if (progressAtStart === progressRevision.current) {
        const next = new Map([...telemetry.current].filter(([, item]) => item.done));
        for (const item of data.active_progress || []) updateProgress(next, item);
        telemetry.current = next;
        if (!pausedRef.current) {
          const values = [...next.values()];
          setProgress(previous => sameRows(previous, values) ? previous : values);
        }
      }
    } catch (error) {
      if (error.name !== 'AbortError' && revision === historyRequest.current.revision) setHistoryError(error.message);
    } finally {
      if (revision === historyRequest.current.revision) setLoading(false);
    }
  }, [merge, buildLogParams]);

  const loadMoreHistory = useCallback(async () => {
    if (pausedRef.current || !hasMoreRef.current || olderRequest.current.loading || olderCursor.current == null) return;
    const controller = new AbortController();
    olderRequest.current = { controller, loading: true };
    setLoadingMore(true);
    try {
      const params = buildLogParams({ limit: String(HISTORY_PAGE_SIZE), before_id: String(olderCursor.current) });
      const data = await getJson(`/api/logs?${params}`, controller.signal);
      merge(data.logs || [], 'history');
      olderPagesLoaded.current = true;
      olderCursor.current = data.meta?.next_before_id ?? null;
      hasMoreRef.current = !!data.meta?.has_more;
      setHasMoreHistory(hasMoreRef.current);
      setUpdatedAt(Date.now() / 1000);
      setHistoryError('');
    } catch (error) {
      if (error.name !== 'AbortError') setHistoryError(error.message);
    } finally {
      if (olderRequest.current.controller === controller) {
        olderRequest.current = { controller: null, loading: false };
        setLoadingMore(false);
      }
    }
  }, [merge, buildLogParams]);

  useEffect(() => { loadHistory(); }, [loadHistory]);
  useEffect(() => {
    const next = { ...filtersRef.current, level, source, component };
    const previous = filtersRef.current;
    filtersRef.current = next;
    if (previous.level === next.level && previous.source === next.source && previous.component === next.component) return;
    loadHistory();
  }, [level, source, component, loadHistory]);
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = query.trim();
      if (filtersRef.current.keyword === next) return;
      filtersRef.current = { ...filtersRef.current, keyword: next };
      loadHistory();
    }, 350);
    return () => clearTimeout(timer);
  }, [query, loadHistory]);

  useEffect(() => {
    const stream = new EventSource('/api/logs/stream');
    let flushTimer = null;
    let buffer = [];
    let progressChanged = false;
    const flush = () => {
      flushTimer = null;
      if (buffer.length) {
        const batch = buffer;
        buffer = [];
        merge(batch, 'stream');
      }
      if (progressChanged) {
        progressChanged = false;
        if (!pausedRef.current) setProgress([...telemetry.current.values()]);
      }
    };
    stream.onopen = () => {
      setConnection('live');
      setStreamError('');
      // Re-read the newest page after the subscription is attached so the
      // handoff between persistent history and live events has no blind gap.
      loadHistory();
    };
    stream.onerror = () => {
      setConnection('reconnecting');
      setStreamError('实时日志流已断开，正在重连；历史记录仍可查看。');
    };
    stream.onmessage = event => {
      try {
        const row = JSON.parse(event.data);
        if (row.ephemeral) {
          progressRevision.current += 1;
          updateProgress(telemetry.current, row);
          progressChanged = true;
        } else buffer.push(row);
        if (flushTimer === null) flushTimer = setTimeout(flush, 80);
      } catch (error) {
        setStreamError(`日志流解析失败：${error.message}`);
      }
    };
    return () => {
      clearTimeout(flushTimer);
      stream.close();
      historyRequest.current.controller?.abort();
      olderRequest.current.controller?.abort();
    };
  }, [loadHistory, merge]);

  useEffect(() => {
    let stopped = false;
    let timer;
    let controller;
    const poll = async () => {
      controller = new AbortController();
      try {
        const state = await getJson('/api/logs/state', controller.signal);
        if (!stopped) setRuntime(previous => ({ ...state, checked_at: state.error && previous?.error ? previous.checked_at : state.checked_at }));
      } catch (error) {
        if (!stopped && error.name !== 'AbortError') {
          setRuntime(previous => ({ ...previous, checked_at: previous?.checked_at ?? Date.now() / 1000, error: error.message }));
        }
      } finally {
        if (!stopped) timer = setTimeout(poll, 10000);
      }
    };
    poll();
    return () => { stopped = true; clearTimeout(timer); controller?.abort(); };
  }, []);

  const filtered = useMemo(
    () => filterLogs(rows, { source, level, component, query }),
    [rows, source, level, component, query],
  );
  const components = useMemo(() => [...new Set(
    [...rows, ...progress]
      .filter(row => !source || (row.source_domain || 'unknown') === source)
      .map(row => row.component)
      .filter(Boolean),
  )].sort(), [rows, progress, source]);
  const sources = useMemo(() => [...new Set(
    [...rows, ...progress].map(row => row.source_domain || 'unknown'),
  )].sort(), [rows, progress]);
  const cards = useMemo(
    () => buildLogCards(rows, { progress, runtime, filters: { source, level, component, query } }),
    [rows, progress, runtime, source, level, component, query],
  );

  const ensureViewportFilled = useCallback(() => {
    const element = viewport.current;
    if (!element || pausedRef.current || !hasMoreRef.current || olderRequest.current.loading) return;
    if (element.scrollHeight <= element.clientHeight + 64) loadMoreHistory();
  }, [loadMoreHistory]);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(ensureViewportFilled);
    observer.observe(element);
    const list = element.querySelector('.log-virtual-list');
    if (list) observer.observe(list);
    const frame = requestAnimationFrame(ensureViewportFilled);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [cards.length, rows.length, ensureViewportFilled]);

  const scrollToLatest = useCallback(() => {
    const element = viewport.current;
    if (!element) return;
    programmaticScroll.current = true;
    element.scrollTop = 0;
    requestAnimationFrame(() => requestAnimationFrame(() => { programmaticScroll.current = false; }));
  }, []);

  useEffect(() => {
    if (followLatest && !paused) scrollToLatest();
  }, [rows, progress, followLatest, paused, scrollToLatest]);

  const togglePause = () => {
    const next = !pausedRef.current;
    pausedRef.current = next;
    setPaused(next);
    if (!next) {
      const latest = [...records.current.values()].sort((a, b) => a.ts - b.ts || (a.id || 0) - (b.id || 0));
      setRows(latest);
      setProgress([...telemetry.current.values()]);
      setPending(0);
      loadHistory();
    }
  };

  const exportLogs = () => {
    const payload = {
      source: 'kernel.hub_logs + native ABI + Web SSE',
      filters: { source, level, component, query },
      history: { ...meta, loaded_records: rows.length, has_more: hasMoreHistory, next_before_id: olderCursor.current },
      records: rows,
      items: cards.map(item => ({ key: item.key, startedAt: item.startedAt, endedAt: item.endedAt, record: item.record, records: item.records, entries: item.entries })),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'atelier-runtime-logs.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const resolveMedia = useCallback(path => {
    if (typeof path !== 'string') return null;
    return /^(https?:|data:|\/)/.test(path) ? path : null;
  }, []);

  return (
    <AtelierShell
      workspace="工作空间"
      navigation={<RuntimeNavigation active="logs" />}
      activePage="logs"
    >
      <PageHeading
        title="运行日志"
        description="查看各域持久化记录、实时事件和执行进度。"
        actions={<>
          <Button size="small" variant="ghost" onClick={loadHistory} disabled={loading}>{loading ? '读取中…' : '刷新历史'}</Button>
          <Button size="small" variant="ghost" icon="upload" onClick={exportLogs} disabled={!cards.length}>导出当前结果</Button>
        </>}
      />

      <Panel className="log-filter-panel log-console--workspace">
        <div className="log-filters">
          <Field label="来源域">
            <Select value={source} onChange={event => { setSource(event.target.value); setComponent(''); }} options={[
              { value: '', label: '全部来源' },
              ...sources.map(value => ({ value, label: value === 'unknown' ? '未知（旧日志）' : value })),
            ]} />
          </Field>
          <Field label="级别">
            <Select value={level} onChange={event => setLevel(event.target.value)} options={[
              { value: '', label: '全部级别' }, 'DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL',
            ]} />
          </Field>
          <Field label="组件">
            <Select value={component} onChange={event => setComponent(event.target.value)} options={[
              { value: '', label: '全部组件' }, ...components,
            ]} />
          </Field>
          <Field className="log-search" label="关键词">
            <Input aria-label="搜索日志关键词" placeholder="消息、阶段或组件" value={query} onChange={event => setQuery(event.target.value)} />
          </Field>
        </div>
        <div className="log-meta">
          <span>{cards.length} 条匹配 · 缓存 {rows.length} 条{paused ? ` · 已暂停（${pending} 条待显示）` : ''}</span>
          <Checkbox label="跟随最新" checked={followLatest} onChange={event => { setFollowLatest(event.target.checked); if (event.target.checked) scrollToLatest(); }} />
          <Button size="small" variant="ghost" onClick={togglePause}>{paused ? '继续接收' : '暂停显示'}</Button>
          <Button size="small" variant="ghost" onClick={() => { setSource(''); setLevel(''); setComponent(''); setQuery(''); }}>清除筛选</Button>
        </div>
      </Panel>

      <Panel className="log-console log-console--workspace">
        <div className="log-list-heading"><h2>日志流</h2><div className="log-stream-status"><Badge tone={connection === 'live' ? 'success' : 'warning'}>{connection === 'live' ? '实时流已连接' : connection === 'connecting' ? '正在连接' : '断线重连中'}</Badge><span>{meta ? `已载入 ${rows.length} 条历史与实时记录` : '等待历史记录'}</span></div></div>
        {(historyError || streamError) && <div className="log-errors" role="alert">
          {historyError && <p>历史读取失败：{historyError}</p>}
          {streamError && <p>{streamError}</p>}
        </div>}
        <div
          ref={viewport}
          className="log-viewport"
          data-log-scroll="true"
          tabIndex={0}
          aria-label="日志卡片流"
          onWheel={() => { if (followLatest) setFollowLatest(false); }}
          onScroll={event => {
            if (programmaticScroll.current) return;
            if (followLatest && event.currentTarget.scrollTop > 60) setFollowLatest(false);
            else if (!followLatest && event.currentTarget.scrollTop <= 20) setFollowLatest(true);
            const element = event.currentTarget;
            if (element.scrollHeight - element.clientHeight - element.scrollTop < 480) loadMoreHistory();
          }}
          onKeyDown={event => { if (['PageDown', 'PageUp', 'End', 'ArrowDown', 'ArrowUp'].includes(event.key)) setFollowLatest(false); }}
        >
          {cards.length ? (
            <div className="stack log-stream-content">
              <VirtualLogList items={cards} viewportRef={viewport} renderItem={item => (
                <LogCard
                  expanded={expanded.get(item.key) ?? false}
                  onExpandedChange={value => setExpanded(previous => new Map(previous).set(item.key, value))}
                  record={item.record}
                  displayMode={item.mode}
                  startedAt={item.startedAt}
                  endedAt={item.endedAt}
                  outcome={item.outcome}
                  frozenAt={item.frozenAt}
                  estimatedEnd={item.estimatedEnd}
                  entries={item.entries}
                  stages={item.stages}
                  records={item.records}
                  resolveMedia={resolveMedia}
                  onDetails={record => setSelected(record === item.record ? { ...record, aggregated_records: item.records } : record)}
                />
              )} />
            </div>
          ) : (
            <div className="empty">
              <Icon name="book" />
              <b>{loading ? '正在读取内核日志' : rows.length ? '没有符合筛选条件的日志' : historyError ? '无法读取日志' : '当前窗口没有日志'}</b>
              <p>{rows.length ? '调整筛选条件，或向下滚动读取更早记录。' : '新日志产生后会在这里显示。'}</p>
            </div>
          )}
        </div>
        <div className="log-bottom">
          <span>{meta ? `已载入 ${rows.length} 条记录${loadingMore ? ' · 正在读取更早记录…' : hasMoreHistory ? ' · 向下滚动继续读取' : ' · 已到最早记录'}` : '等待历史记录'}</span>
          <span>{updatedAt ? `上次同步 ${formatDate(updatedAt)}` : '等待同步'}</span>
        </div>
      </Panel>

      <Drawer open={!!selected} onClose={() => setSelected(null)} title="原始日志记录">
        {selected && <div className="stack">
          <DetailList items={[
            ['来源域', selected.source_domain || '未知（旧日志）'],
            ['时间', formatDate(selected.ts)],
            ['级别', selected.level || 'INFO'],
            ['组件', selected.component || '—'],
            ['生命周期阶段', selected.phase || '—'],
            ['持久化 ID', selected.id ? `#${selected.id}` : '实时记录'],
          ]} />
          <h4 className="log-detail-title">JSON</h4>
          <pre className="log-detail-json">{JSON.stringify(selected, null, 2)}</pre>
        </div>}
      </Drawer>
    </AtelierShell>
  );
}






