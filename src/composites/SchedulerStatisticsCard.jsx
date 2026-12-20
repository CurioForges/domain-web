import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Button, Icon, Panel, Select } from '../ui';
import { invokeHandler } from '../api/handler-call.mjs';
import { getRuntimeAvailability, subscribeRuntimeAvailability, isDomainAvailable } from '../runtime-domains.mjs';
import { breakdownLabel, buildChannelNameMap } from '../channel-directory.mjs';
import '../styles/scheduler-statistics.css';

const STATUS_LABELS = {
  idle: '待启动',
  queued: '排队中',
  running: '执行中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

const PUBLISH_STATUS_LABELS = {
  waiting_pipeline: '等待管线完成',
  blocked_pipeline: '管线失败或取消',
  pending: '待发布',
  publishing: '发布中',
  published: '已发布',
  failed: '发布失败',
  discarded: '已丢弃',
  needs_human: '待人工核验',
  cancelled: '已取消',
  interrupted: '已中断',
};

const BREAKDOWN_OPTIONS = [
  { value: 'task_type', label: '按任务类型' },
  { value: 'channel_id', label: '按频道' },
  { value: 'target_lang', label: '按目标语言' },
];

const EMPTY_DATA = { overview: null, trends: null, breakdown: null, publishing: null };
const EMPTY_ERRORS = { overview: '', trends: '', breakdown: '', publishing: '' };
const EMPTY_LOADING = { overview: false, trends: false, breakdown: false, publishing: false };

function formatPercent(value) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '—';
}

function formatDuration(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  if (hours) return `${hours} 小时 ${minutes} 分`;
  if (minutes) return `${minutes} 分 ${remainder} 秒`;
  return `${remainder} 秒`;
}

function formatTime(value) {
  if (!value) return '尚未读取';
  return new Date(value).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function loadRunningJobDisplays(summaries) {
  const [videosResult, accountsResult] = await Promise.allSettled([
    invokeHandler('daemons.videos', {}, 'Ephemeral', 20),
    invokeHandler('publishers.accounts', {}, 'Ephemeral', 20),
  ]);
  const videos = videosResult.status === 'fulfilled' && Array.isArray(videosResult.value)
    ? videosResult.value
    : [];
  const accounts = accountsResult.status === 'fulfilled' && Array.isArray(accountsResult.value)
    ? accountsResult.value
    : [];
  const accountByKey = new Map(accounts.map(account => [account.key, account]));

  return Promise.all(summaries.map(async summary => {
    try {
      const job = await invokeHandler('scheduler.get', { job_id: summary.job_id }, 'Ephemeral', 20);
      const params = job.params || job.pipeline_params || {};
      const video = videos.find(item => item.url === job.video_url || item.video_url === job.video_url);
      const payloadTargets = Object.entries(job.publish_payload?.targets || {});
      const accountNames = payloadTargets.length
        ? payloadTargets.map(([platform, target]) => {
          const name = target?.account_name || target?.account;
          return name ? `${platform} · ${name}` : platform;
        })
        : (Array.isArray(params.publish_targets) ? params.publish_targets : []).map(target => {
          const key = String(target?.connection_id || '');
          const account = accountByKey.get(key);
          const platform = account?.platform || key.split(':', 1)[0];
          const name = account?.name || account?.account_id || key.split(':').slice(1).join(':') || key;
          return [platform, name].filter(Boolean).join(' · ');
        });
      const conciseAccounts = accountNames.length > 2
        ? `${accountNames.slice(0, 2).join('、')} 等 ${accountNames.length} 个`
        : accountNames.join('、');
      return [summary.job_id, {
        title: video?.title || job.title || params.text || params.title || '',
        targetAccounts: conciseAccounts || (params.publish_to_platform ? '未配置账号' : '未设置'),
      }];
    } catch {
      return [summary.job_id, { title: '', targetAccounts: '任务信息暂不可用' }];
    }
  }));
}

function dayLabel(bucket) {
  const date = new Date(Number(bucket.start_ts) * 1000);
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
  }).format(date);
}

function MetricTile({ label, value, detail, tone = '' }) {
  return (
    <div className={`scheduler-stat-metric ${tone ? `is-${tone}` : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}

function StatusList({ counts, labels = STATUS_LABELS, total, className = '' }) {
  const states = Object.keys(labels);
  return (
    <div className={`scheduler-stat-status-list ${className}`}>
      {states.map(status => {
        const count = Number(counts?.[status] || 0);
        const share = total > 0 ? Math.min(100, count / total * 100) : 0;
        return (
          <div className="scheduler-stat-status-row" key={status}>
            <span>{labels[status]}</span>
            <div className="scheduler-stat-meter" aria-label={`${labels[status]} ${count} 项`}>
              <i className={`state-${status}`} style={{ width: `${share}%` }} />
            </div>
            <b>{count.toLocaleString('zh-CN')}</b>
          </div>
        );
      })}
    </div>
  );
}

function Section({ title, error, loading, stale = false, children, className = '' }) {
  if (error && !stale) return null;
  return (
    <section className={`scheduler-stat-section ${className}`}>
      <h3>{title}</h3>
      {error && stale && <p className="scheduler-stat-error" role="alert">读取失败：{error}；下方保留上次成功结果。</p>}
      {!error && loading
        ? <p className="scheduler-stat-placeholder" aria-live="polite">正在读取…</p>
        : (!error || stale) && children}
    </section>
  );
}

function TrendChart({ buckets = [] }) {
  const maximum = Math.max(1, ...buckets.flatMap(bucket => [Number(bucket.created) || 0, Number(bucket.completed) || 0]));
  const accessibleSummary = buckets.map(bucket => `${dayLabel(bucket)}：新建 ${bucket.created || 0}，完成 ${bucket.completed || 0}`).join('；');
  return (
    <div className="scheduler-stat-trend-chart" role="img" aria-label={`最近七天任务趋势。${accessibleSummary}`}>
      <div className="scheduler-stat-trend-legend">
        <span><i className="created" />新建</span>
        <span><i className="succeeded" />成功</span>
        <span><i className="failed" />失败</span>
        <span><i className="cancelled" />取消</span>
      </div>
      <div className="scheduler-stat-trend-columns">
        {buckets.map(bucket => {
          const created = Number(bucket.created) || 0;
          const completed = Number(bucket.completed) || 0;
          const createdHeight = created ? Math.max(3, created / maximum * 100) : 0;
          const completedHeight = completed ? Math.max(3, completed / maximum * 100) : 0;
          return (
            <div className="scheduler-stat-trend-day" key={`${bucket.start_ts}-${bucket.end_ts}`}>
              <div className="scheduler-stat-bars" title={`${dayLabel(bucket)}：新建 ${created}，完成 ${completed}（成功 ${bucket.succeeded || 0}、失败 ${bucket.failed || 0}、取消 ${bucket.cancelled || 0}）`}>
                <i className="created" style={{ height: `${createdHeight}%` }} />
                <span className="completed-stack" style={{ height: `${completedHeight}%` }}>
                  {['succeeded', 'failed', 'cancelled'].map(status => {
                    const count = Number(bucket[status]) || 0;
                    return <i key={status} className={status} style={{ height: completed ? `${count / completed * 100}%` : '0%' }} />;
                  })}
                </span>
              </div>
              <span>{dayLabel(bucket)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BreakdownRows({ groups = [], groupBy, channelNames }) {
  const sortedGroups = useMemo(() => [...groups].sort((left, right) => right.total - left.total), [groups]);
  const visibleGroups = sortedGroups.slice(0, 8);
  const groupLabel = groupBy === 'channel_id' ? '频道' : groupBy === 'target_lang' ? '目标语言' : '任务类型';
  if (!visibleGroups.length) return <p className="scheduler-stat-placeholder">当前范围内没有任务分组。</p>;
  return (
    <div className="scheduler-stat-breakdown">
      <div className="scheduler-stat-breakdown-head" aria-hidden="true">
        <span>{groupLabel}</span><span>任务数</span><span>成功率</span><span>成功视频时长</span>
      </div>
      {visibleGroups.map(group => {
        const label = breakdownLabel(groupBy, group.value, channelNames);
        const title = groupBy === 'channel_id' && group.value && label !== group.value
          ? `${label} · ${group.value}`
          : label;
        return (
          <div className="scheduler-stat-breakdown-row" key={group.value || '__empty__'}>
            <div className="scheduler-stat-breakdown-name" title={title}>
              <strong>{label}</strong>
              <small>{Number(group.by_status?.succeeded || 0).toLocaleString('zh-CN')} 完成 · {Number(group.by_status?.failed || 0).toLocaleString('zh-CN')} 失败</small>
            </div>
            <b>{Number(group.total || 0).toLocaleString('zh-CN')}</b>
            <span>{formatPercent(group.success_rate)}</span>
            <span>{formatDuration(group.successful_video_duration_sec)}</span>
          </div>
        );
      })}
      {sortedGroups.length > visibleGroups.length && <p className="scheduler-stat-footnote">显示任务数最多的 8 组，共 {sortedGroups.length} 组。</p>}
    </div>
  );
}

function PublishStatistics({ value }) {
  const jobs = value?.jobs || {};
  const targets = value?.targets || {};
  const platforms = targets.by_platform || [];
  return (
    <div className="scheduler-stat-publishing">
      <div className="scheduler-stat-publish-summary">
        <div><span>发布任务</span><strong>{Number(jobs.total || 0).toLocaleString('zh-CN')}</strong></div>
        <div><span>未解析目标</span><strong>{Number(value?.jobs_without_resolved_targets || 0).toLocaleString('zh-CN')}</strong></div>
        <div><span>发布目标</span><strong>{Number(targets.total || 0).toLocaleString('zh-CN')}</strong></div>
      </div>
      <StatusList
        counts={jobs.by_status}
        labels={PUBLISH_STATUS_LABELS}
        total={jobs.total || 0}
        className="scheduler-stat-publish-statuses"
      />
      {platforms.length > 0 && (
        <div className="scheduler-stat-platforms">
          {platforms.map(platform => (
            <div className="scheduler-stat-platform" key={platform.platform}>
              <div><strong>{platform.platform}</strong><span>{Number(platform.total || 0).toLocaleString('zh-CN')} 个目标</span></div>
              <p>
                {Object.entries(PUBLISH_STATUS_LABELS).filter(([status])=>Number(platform.by_status?.[status]||0)>0).map(([status,label])=>(
                  <span key={status}>{label} {Number(platform.by_status[status]).toLocaleString('zh-CN')}</span>
                ))}
              </p>
            </div>
          ))}
        </div>
      )}
      {!platforms.length && <p className="scheduler-stat-placeholder">当前没有已解析的平台发布目标。</p>}
      <p className="scheduler-stat-footnote">待发布状态不区分尚未投递与已投递等待处理；待人工核验不提供常规重试，取消和中断可显式重试。</p>
    </div>
  );
}

/** Homepage aggregate card backed directly by scheduler's read-only Ephemeral handlers. */
export function SchedulerStatisticsCard() {
  const runtimeAvailability = useSyncExternalStore(
    subscribeRuntimeAvailability,
    getRuntimeAvailability,
    getRuntimeAvailability,
  );
  const schedulerAvailable = isDomainAvailable('scheduler');
  const publishersAvailable = isDomainAvailable('publishers');
  const [data, setData] = useState(EMPTY_DATA);
  const [errors, setErrors] = useState(EMPTY_ERRORS);
  const [loading, setLoading] = useState({ overview: true, trends: true, breakdown: true, publishing: true });
  const [startupWaiting, setStartupWaiting] = useState(false);
  const [readinessError, setReadinessError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [breakdownLoading, setBreakdownLoading] = useState(false);
  const [groupBy, setGroupBy] = useState(() => (isDomainAvailable('daemons') ? 'channel_id' : 'task_type'));
  const [channelNames, setChannelNames] = useState(() => new Map());
  const [lastUpdated, setLastUpdated] = useState(null);
  const [runningJobDisplays, setRunningJobDisplays] = useState({});
  const mounted = useRef(false);
  const fullSequence = useRef(0);
  const breakdownSequence = useRef(0);
  const channelSequence = useRef(0);
  const groupByRef = useRef(groupBy);
  const defaultGroupResolved = useRef(false);
  const loadedData = useRef(EMPTY_DATA);
  groupByRef.current = groupBy;

  const loadChannelNames = useCallback(async () => {
    const sequence = ++channelSequence.current;
    try {
      const channels = await invokeHandler('daemons.channels', {}, 'Ephemeral', 20);
      if (mounted.current && sequence === channelSequence.current) {
        setChannelNames(buildChannelNameMap(channels));
      }
    } catch {
      // The channel name is a display label only. Keep the channel_id fallback
      // when the daemons domain is not available or the lookup fails.
    }
  }, []);

  const loadBreakdown = useCallback(async nextGroupBy => {
    const sequence = ++breakdownSequence.current;
    setBreakdownLoading(true);
    setErrors(current => ({ ...current, breakdown: '' }));
    try {
      const readiness = await invokeHandler('scheduler.ping', {}, 'Ephemeral', 20);
      if (!mounted.current || sequence !== breakdownSequence.current) return;
      if (readiness?.ready !== true) {
        setStartupWaiting(true);
        setReadinessError('');
        return;
      }
      setStartupWaiting(false);
      setReadinessError('');
      if (nextGroupBy === 'channel_id') void loadChannelNames();
      const result = await invokeHandler('scheduler.breakdown', { group_by: nextGroupBy }, 'Ephemeral', 45);
      if (mounted.current && sequence === breakdownSequence.current) {
        setData(current => {
          const updated = { ...current, breakdown: result };
          loadedData.current = updated;
          return updated;
        });
      }
    } catch (reason) {
      if (reason?.status === 'domain_not_running') {
        // 域没运行是"尚未启动"，不是错误；调度器起来后元数据会驱动重试。
        if (mounted.current && sequence === breakdownSequence.current) {
          setStartupWaiting(true);
          setReadinessError('');
        }
        return;
      }
      if (mounted.current && sequence === breakdownSequence.current) {
        setReadinessError(`检查 Scheduler 就绪状态失败：${reason.message || String(reason)}`);
      }
    } finally {
      if (mounted.current && sequence === breakdownSequence.current) setBreakdownLoading(false);
    }
  }, [loadChannelNames]);

  const refreshAll = useCallback(async (requestedGroupBy = groupByRef.current) => {
    const sequence = ++fullSequence.current;
    const breakdownAtStart = ++breakdownSequence.current;
    setRefreshing(true);
    setStartupWaiting(false);
    setReadinessError('');
    setLoading({
      overview: !loadedData.current.overview,
      trends: !loadedData.current.trends,
      breakdown: !loadedData.current.breakdown,
      publishing: !loadedData.current.publishing,
    });
    setErrors(EMPTY_ERRORS);
    let readiness;
    try {
      readiness = await invokeHandler('scheduler.ping', {}, 'Ephemeral', 20);
    } catch (reason) {
      if (mounted.current && sequence === fullSequence.current) {
        if (reason?.status === 'domain_not_running') {
          setStartupWaiting(true);
          setReadinessError('');
        } else {
          setReadinessError(`检查 Scheduler 就绪状态失败：${reason.message || String(reason)}`);
        }
        setLoading(EMPTY_LOADING);
        setRefreshing(false);
      }
      return;
    }
    if (!mounted.current || sequence !== fullSequence.current) return;
    if (readiness?.ready !== true) {
      setStartupWaiting(true);
      setLoading(EMPTY_LOADING);
      setRefreshing(false);
      return;
    }
    if (requestedGroupBy === 'channel_id') void loadChannelNames();
    const requests = [
      ['overview', () => invokeHandler('scheduler.stats', {}, 'Ephemeral', 45)],
      ['trends', () => invokeHandler('scheduler.trends', { bucket: 'day', timezone: 'Asia/Shanghai' }, 'Ephemeral', 45)],
      ['breakdown', () => invokeHandler('scheduler.breakdown', { group_by: requestedGroupBy }, 'Ephemeral', 45)],
      ['publishing', () => invokeHandler('scheduler.publish_stats', {}, 'Ephemeral', 45)],
    ];
    const results = await Promise.allSettled(requests.map(([, load]) => load()));
    if (!mounted.current || sequence !== fullSequence.current) return;
    const overviewResult = results[0];
    if (overviewResult.status === 'fulfilled') {
      const summaries = (overviewResult.value?.running_jobs || []).slice(0, 4);
      setRunningJobDisplays(current => summaries.length
        ? Object.fromEntries(summaries.map(job => [job.job_id, current[job.job_id] || { loading: true }]))
        : {});
      if (summaries.length) {
        void loadRunningJobDisplays(summaries).then(entries => {
          if (mounted.current && sequence === fullSequence.current) {
            setRunningJobDisplays(Object.fromEntries(entries.map(([jobId, display]) => [jobId, { ...display, loading: false }])));
          }
        });
      }
    }
    const nextData = {};
    const nextErrors = {};
    results.forEach((result, index) => {
      const [key] = requests[index];
      if (key === 'breakdown' && breakdownAtStart !== breakdownSequence.current) return;
      if (result.status === 'fulfilled') {
        nextData[key] = result.value;
        nextErrors[key] = '';
      }
      else nextErrors[key] = result.reason?.message || String(result.reason);
    });
    setData(current => {
      const updated = { ...current, ...nextData };
      loadedData.current = updated;
      return updated;
    });
    setErrors(current => ({ ...current, ...nextErrors }));
    setLoading({ overview: false, trends: false, breakdown: false, publishing: false });
    setRefreshing(false);
    setLastUpdated(Date.now());
  }, [loadChannelNames]);

  useEffect(() => {
    mounted.current = true;
    if (schedulerAvailable) refreshAll(groupByRef.current);
    return () => {
      mounted.current = false;
      fullSequence.current += 1;
      breakdownSequence.current += 1;
    };
  }, [refreshAll, schedulerAvailable]);

  useEffect(() => {
    if (!runtimeAvailability.initialized || defaultGroupResolved.current) return;
    defaultGroupResolved.current = true;
    // Before /api/assembly resolves, isDomainAvailable() is optimistically
    // true so the first render starts with 按频道. If there is no monitor
    // domain in this variant, settle back to the task-type default.
    if (!isDomainAvailable('daemons') && groupByRef.current === 'channel_id') {
      setGroupBy('task_type');
      if (schedulerAvailable) void loadBreakdown('task_type');
    }
  }, [runtimeAvailability.initialized, schedulerAvailable, loadBreakdown]);

  const counts = data.overview?.by_status || {};
  const total = Number(data.overview?.total || 0);
  const runningJobs = data.overview?.running_jobs || [];
  const hasAnyData = Object.values(data).some(Boolean);

  if (!schedulerAvailable || !hasAnyData) return null;

  return (
    <Panel className="scheduler-statistics-card">
      <header className="scheduler-statistics-heading">
        <div className="scheduler-statistics-title">
          <span className="scheduler-statistics-icon"><Icon name="layers" size={18} /></span>
          <div>
            <h2>任务统计</h2>
            <p>来自 Scheduler 的保留任务记录；不包含已删除任务。</p>
          </div>
        </div>
        <div className="scheduler-statistics-actions">
          {lastUpdated && <span>更新于 {formatTime(lastUpdated)}</span>}
          <Button size="small" icon="sliders" onClick={() => refreshAll(groupBy)} disabled={refreshing}>
            {refreshing ? '读取中…' : '刷新统计'}
          </Button>
        </div>
      </header>

      {startupWaiting && <p className="scheduler-stat-placeholder" role="status">Scheduler 正在完成启动恢复，暂时保留上次成功的统计数据。就绪后可再次刷新。</p>}
      {readinessError && <p className="scheduler-stat-error" role="alert">{readinessError}</p>}

      {data.overview && <div className="scheduler-statistics-metrics" aria-busy={loading.overview}>
        <MetricTile label="任务总数" value={total.toLocaleString('zh-CN')} detail="当前保留任务" />
        <MetricTile label="执行中" value={Number(counts.running || 0).toLocaleString('zh-CN')} detail={`${runningJobs.length.toLocaleString('zh-CN')} 条运行摘要`} tone="running" />
        <MetricTile label="成功率" value={formatPercent(data.overview.success_rate)} detail="已完成与失败任务中成功占比" tone="success" />
        <MetricTile label="并发上限" value={String(data.overview.concurrency ?? '—')} detail="Scheduler 当前执行并发" />
      </div>}

      <div className="scheduler-statistics-grid">
        <Section title="任务状态" loading={loading.overview} error={errors.overview} stale={!!data.overview}>
          <StatusList counts={counts} total={total} />
        </Section>

        <Section title="最近七天" loading={loading.trends} error={errors.trends} stale={!!data.trends} className="scheduler-stat-trend-section">
          {(data.trends?.buckets || []).length
            ? <TrendChart buckets={data.trends.buckets} />
            : <p className="scheduler-stat-placeholder">最近七天暂无任务趋势。</p>}
          <p className="scheduler-stat-footnote">新建按创建时间统计；成功、失败和取消按当前终态时间统计。</p>
        </Section>

        <Section title="任务分组" loading={loading.breakdown || breakdownLoading} error={errors.breakdown} stale={!!data.breakdown} className={`scheduler-stat-breakdown-section${publishersAvailable ? '' : ' is-full-width'}`}>
          <div className="scheduler-stat-section-toolbar">
            <span>成功率不含已取消任务</span>
            <Select aria-label="任务统计分组方式" value={groupBy} options={BREAKDOWN_OPTIONS} onChange={event => {
              const next = event.target.value;
              setGroupBy(next);
              loadBreakdown(next);
            }} />
          </div>
          <BreakdownRows groups={data.breakdown?.groups || []} groupBy={groupBy} channelNames={channelNames} />
        </Section>

        {publishersAvailable && <Section title="发布情况" loading={loading.publishing} error={errors.publishing} stale={!!data.publishing} className="scheduler-stat-publish-section">
          <PublishStatistics value={data.publishing} />
        </Section>}
      </div>

      {runningJobs.length > 0 && (
        <section className="scheduler-stat-running">
          <h3><Icon name="play" size={14} /> 正在执行的任务</h3>
          <div className="scheduler-stat-running-list">
            {runningJobs.slice(0, 4).map(job => (
              <article key={job.job_id}>
                <div className="scheduler-stat-running-summary">
                  <div className="scheduler-stat-running-title">
                    <strong title={runningJobDisplays[job.job_id]?.title || undefined}>
                      {runningJobDisplays[job.job_id]?.title || (runningJobDisplays[job.job_id]?.loading ? '正在读取标题…' : '任务标题暂不可用')}
                    </strong>
                  </div>
                  <div className="scheduler-stat-running-actions">
                    <span>{job.progress != null && Number.isFinite(Number(job.progress)) ? `${Math.round(Number(job.progress))}%` : '处理中'}</span>
                    <a className="btn secondary small" href={`/jobs?job_id=${encodeURIComponent(job.job_id)}`}>查看任务</a>
                  </div>
                </div>
                <div className="scheduler-stat-running-meta">
                  {publishersAvailable && <div><small>发布目标</small><span>{runningJobDisplays[job.job_id]?.targetAccounts || '正在读取…'}</span></div>}
                  <div><small>目标语言</small><span>{job.target_lang || '—'}</span></div>
                </div>
                <div className="scheduler-stat-running-progress">
                  <i style={{ width: `${Math.max(0, Math.min(100, Number(job.progress) || 0))}%` }} />
                </div>
              </article>
            ))}
          </div>
          {runningJobs.length > 4 && <p className="scheduler-stat-footnote">另有 {runningJobs.length - 4} 条执行中任务。</p>}
        </section>
      )}

      <footer className="scheduler-statistics-footnote">
        <span>统计范围：保留任务 · 单次读取不是跨接口事务快照。</span>
        <span>数据按需读取；不会随域状态面板每 5 秒轮询。</span>
      </footer>
    </Panel>
  );
}
