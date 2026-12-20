import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AtelierShell,
  Badge,
  Button,
  Checkbox,
  ComboBox,
  EmptyState,
  Field,
  Input,
  Modal,
  NumberInput,
  PageHeading,
  Panel,
  Select,
  RuntimeNavigation,
  ConfirmDialog,
  TaskCreatePanel,
} from '../../library';
import { MonitorSourceCard } from '../../composites/MonitorSourceCard';
import { AccountSelector } from '../../composites/AccountSelector';
import { PublishTargetPicker } from '../../composites/PublishTargetPicker';
import { readChannelPublishTargets } from '../../composites/ChannelPublishBindingMatrix';
import { invokeHandler } from '../../api/handler-call.mjs';
import { importTaskSource, probeTaskSource } from '../../api/task-source.mjs';
import { getRuntimeAvailability, subscribeRuntimeAvailability, isDomainAvailable } from '../../runtime-domains.mjs';
import { publishTargetsVisible, effectivePublishFilter } from '../../monitor-publish-view.mjs';
import { publisherText } from '../../publishers-view.mjs';
import '../../styles/monitor.css';

const PLATFORM_LABELS = { youtube: 'YouTube', bilibili: 'Bilibili' };
const asBool = (value, fallback = false) => value == null ? fallback : typeof value === 'boolean' ? value : Number(value) !== 0;

function freshDraft(source = {}) {
  return {
    channel_input: source.channel_url || '',
    channel_name: source.channel_name || '',
    domain: String(source.domain || '').trim(),
    collection_name: source.collection_name || '',
    cookie_account: source.cookie_account || '',
    enabled: asBool(source.enabled, true),
    auto_job: asBool(source.auto_job),
    task_type: source.task_type || 'video_translate',
    target_lang: source.target_lang || 'zh',
    include_videos: asBool(source.include_videos, true),
    include_shorts: asBool(source.include_shorts),
    singing_detect: asBool(source.singing_detect, true),
    cover_generate: asBool(source.cover_generate, true),
    poll_interval: String(source.poll_interval ?? 3600),
    max_duration_minutes: source.max_duration_minutes == null ? '' : String(source.max_duration_minutes),
  };
}

function specOptions(field) {
  return Array.isArray(field?.options)
    ? field.options.filter(option => typeof option === 'string' || (option && typeof option === 'object' && typeof option.value === 'string'))
    : [];
}

function optionValue(option) {
  return typeof option === 'string' ? option : option?.value;
}

function targetLangFor(pipeline, current) {
  const field = (pipeline?.create_spec || pipeline?.fields || []).find(item => item.name === 'target_lang');
  const values = specOptions(field).map(optionValue);
  if (values.includes(current)) return current;
  if (values.includes(field?.default)) return field.default;
  return values[0] || field?.default || current || 'zh';
}

function formatTimestamp(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return '尚无轮询记录';
  return new Date(seconds * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
}

function formatVideoTimestamp(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return '时间未知';
  return new Date(seconds * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
}

function formatVideoDuration(value) {
  if (value == null || value === '') return '时长未知';
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) return '时长未知';
  const wholeSeconds = Math.floor(seconds);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const remainder = wholeSeconds % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`;
}

function videoField(video, key) {
  return video?.[key] ?? video?.data?.[key];
}

function safeVideoUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function videoMatchKeys(value) {
  const video = typeof value === 'string' ? null : value;
  const rawUrl = typeof value === 'string' ? value : videoField(video, 'url') || videoField(video, 'video_url') || video?.params?.video_url || video?.pipeline_params?.video_url;
  const urlText = safeVideoUrl(rawUrl);
  const keys = [];
  const videoId = video && videoField(video, 'video_id');
  if (videoId) keys.push(`id:${String(videoId).trim().toLowerCase()}`);
  if (!urlText) return keys;
  const url = new URL(urlText);
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const youtube = ['youtube.com', 'm.youtube.com', 'youtu.be'].includes(host);
  if (youtube) {
    const youtubeId = host === 'youtu.be'
      ? url.pathname.split('/').filter(Boolean)[0]
      : url.searchParams.get('v') || url.pathname.match(/^\/(?:shorts|embed|live)\/([^/?]+)/)?.[1];
    if (youtubeId) keys.push(`youtube:${youtubeId.toLowerCase()}`);
  }
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const query = new URLSearchParams(url.searchParams);
  for (const key of [...query.keys()]) {
    if (/^utm_/i.test(key) || ['feature', 'si', 'ref', 't', 'start', 'time_continue'].includes(key.toLowerCase())) query.delete(key);
  }
  query.sort();
  keys.push(`url:${url.protocol}//${host}${pathname}${query.size ? `?${query}` : ''}`);
  return [...new Set(keys)];
}

function findExistingVideoJob(jobs, video) {
  const videoKeys = new Set(videoMatchKeys(video));
  if (!videoKeys.size) return null;
  return jobs.find(job => videoMatchKeys(job).some(key => videoKeys.has(key))) || null;
}

function DiscoveredVideo({ video, job, jobsStatus, onCreateTask }) {
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const title = videoField(video, 'title') || videoField(video, 'video_id') || '未命名视频';
  const url = safeVideoUrl(videoField(video, 'url'));
  const thumbnail = safeVideoUrl(videoField(video, 'thumbnail'));
  const videoId = videoField(video, 'video_id');
  const duration = videoField(video, 'duration');
  const rawViewCount = videoField(video, 'view_count');
  const viewCount = rawViewCount == null || rawViewCount === '' ? Number.NaN : Number(rawViewCount);
  const publishedAt = videoField(video, 'published_at');
  const discoveredAt = videoField(video, 'discovered_at');

  return (
    <article className="monitor-video-card">
      {url ? (
        <a className="monitor-video-thumbnail" href={url} target="_blank" rel="noreferrer" aria-label={`打开视频：${title}`}>
          {thumbnail && !thumbnailFailed ? <img src={thumbnail} alt="" loading="lazy" onError={() => setThumbnailFailed(true)} /> : <span>暂无缩略图</span>}
        </a>
      ) : (
        <div className="monitor-video-thumbnail">
          {thumbnail && !thumbnailFailed ? <img src={thumbnail} alt="" loading="lazy" onError={() => setThumbnailFailed(true)} /> : <span>暂无缩略图</span>}
        </div>
      )}
      <div className="monitor-video-info">
        {url
          ? <a className="monitor-video-title" href={url} target="_blank" rel="noreferrer">{title}</a>
          : <strong className="monitor-video-title">{title}</strong>}
        {videoId && <span className="monitor-video-id">{videoId}</span>}
        <div className="monitor-video-facts">
          <span>{formatVideoDuration(duration)}</span>
          <span>{Number.isFinite(viewCount) ? `${viewCount.toLocaleString('zh-CN')} 次观看` : '观看量未知'}</span>
        </div>
        <time className="monitor-video-published">发布于 {formatVideoTimestamp(publishedAt)}</time>
        {discoveredAt != null && <time className="monitor-video-published">发现于 {formatVideoTimestamp(discoveredAt)}</time>}
        <div className="monitor-video-actions">
          {job?.job_id
            ? <a className="btn secondary small" href={`/jobs?job_id=${encodeURIComponent(job.job_id)}`}>查看任务</a>
            : jobsStatus === 'loading'
              ? <Button size="small" disabled>正在检查任务…</Button>
            : url
              ? <Button size="small" onClick={() => onCreateTask(video)}>创建任务</Button>
              : <Button size="small" disabled>视频地址不可用</Button>}
        </div>
      </div>
    </article>
  );
}

function ChannelSettingsFields({ draft, onChange, editing, showPublishTargets, channelPlatform, sessionAccounts, sessionAccountsLoading, sessionAccountsError, publishAccounts, publishAccountsLoading, publishAccountsError, publishTargets, onPublishTargetsChange, publishTargetsLoading, publishTargetsError, pipelineCatalog, pipelineCatalogLoading, pipelineCatalogError, domainOptions }) {
  const set = (key, value) => onChange(current => ({ ...current, [key]: value }));
  const platformAccounts = sessionAccounts.filter(account => account.platform === channelPlatform);
  const pipelines = pipelineCatalog?.pipelines || [];
  const selectedPipeline = pipelines.find(item => item.id === draft.task_type);
  const taskTypeOptions = pipelines.map(item => ({ value: item.id, label: item.label || item.id }));
  const targetLangField = (selectedPipeline?.create_spec || selectedPipeline?.fields || []).find(item => item.name === 'target_lang');
  const targetLangOptions = specOptions(targetLangField);
  return (
    <div className="monitor-form-grid">
      <Field label="频道名称">
        <Input value={draft.channel_name} onChange={event => set('channel_name', event.target.value)} placeholder="探测后自动填充，可修改" />
      </Field>
      <Field label="领域 slug（术语库按此匹配，空=通用池）">
        <ComboBox
          aria-label="名词领域 slug"
          options={domainOptions}
          value={draft.domain}
          onChange={event => set('domain', event.target.value)}
          placeholder="选填，例如：star-citizen"
          autoComplete="off"
        />
      </Field>
      <Field label="自动发布合集" help="频道自动任务进入发布流程时使用；留空时使用频道名称。">
        <Input value={draft.collection_name} onChange={event => set('collection_name', event.target.value)} placeholder="留空时使用频道名称" />
      </Field>
      <Field label="轮询间隔（秒）">
        <NumberInput min="10" step="1" value={draft.poll_interval} onChange={event => set('poll_interval', event.target.value)} />
      </Field>
      <Field label="单条视频时长上限" help="留空表示不限制；超出上限的视频不会自动建任务。">
        <NumberInput min="1" step="1" value={draft.max_duration_minutes} onChange={event => set('max_duration_minutes', event.target.value)} placeholder="不限制" />
      </Field>
      <Field label="自动任务类型" help="仅在开启自动建任务时使用；选项来自管线域的当前声明。">
        <Select
          disabled={pipelineCatalogLoading || !taskTypeOptions.length}
          value={selectedPipeline?.id || ''}
          options={taskTypeOptions.length ? taskTypeOptions : [{ value: '', label: pipelineCatalogLoading ? '正在读取管线…' : '暂无可用管线' }]}
          onChange={event => {
            const nextPipeline = pipelines.find(item => item.id === event.target.value);
            onChange(current => ({
              ...current,
              task_type: event.target.value,
              target_lang: targetLangFor(nextPipeline, current.target_lang),
            }));
          }}
        />
      </Field>
      {targetLangField && <Field label={targetLangField.label || '自动任务目标语言'} help="选项来自当前管线声明，并已按可用引擎能力筛选。">
        {targetLangOptions.length
          ? <Select
            value={targetLangFor(selectedPipeline, draft.target_lang)}
            options={targetLangOptions}
            onChange={event => set('target_lang', event.target.value)}
          />
          : <p className="monitor-probe-help" role="status">当前管线未提供目标语言选项，将使用管线默认值：{targetLangField.default || '未声明'}。</p>}
      </Field>}
      {!pipelineCatalogLoading && pipelineCatalogError && <p className="monitor-form-error" role="alert">管线声明读取失败：{pipelineCatalogError}</p>}
      {!pipelineCatalogLoading && !pipelineCatalogError && !pipelines.length && <p className="monitor-probe-help" role="status">{pipelineCatalog?.pipeline_registry?.error || '当前没有可用的自动任务管线。'}</p>}
      {editing && <div className="monitor-session-field">
        <Field group label="采集登录态账号（可选）" help="只显示同平台账号。此账号只在频道采集需要登录态时使用；指定后固定使用该账号会话，留空则尝试同平台任一有效会话。它不设置发布目标。">
          {sessionAccountsLoading
            ? <p className="monitor-session-state" role="status">正在读取平台登录态账号…</p>
            : sessionAccountsError
              ? <><p className="monitor-session-error" role="alert">平台账号读取失败：{sessionAccountsError}</p><p className="monitor-session-state">当前指定账号：{draft.cookie_account || '自动选择'}。保存其他设置时会保留此值。</p></>
              : <AccountSelector
                accounts={platformAccounts}
                mode="single"
                value={draft.cookie_account}
                onChange={value => set('cookie_account', value)}
                ariaLabel="采集登录态账号"
                emptyOption={{ label: '自动选择', description: '留空时使用此平台任一有效登录会话。' }}
                emptyMessage={`暂无${PLATFORM_LABELS[channelPlatform] || channelPlatform || '当前平台'}的登录态账号。公开频道仍可在无需登录时监控。`}
                missingMessage={`当前指定的${PLATFORM_LABELS[channelPlatform] || channelPlatform || '平台'}登录态账号不可用。请选择其他账号，或选择“自动选择”清除指定。`}
              />}
        </Field>
      </div>}
      {showPublishTargets && <div className="monitor-session-field monitor-publish-target-field">
        <Field group label="频道自动任务的发布目标" help="发现视频后自动创建的任务会使用这里绑定的账号发布；任务自身明确指定发布目标时优先使用任务设置。这里与上方的采集登录态账号分开保存。">
          {publishTargetsLoading || publishAccountsLoading
            ? <p className="monitor-session-state" role="status">{editing ? '正在读取频道发布目标和发布账号…' : '正在读取发布账号…'}</p>
            : <>
              {publishTargetsError && <p className="monitor-session-error" role="alert">发布目标读取失败：{publishTargetsError}</p>}
              {publishAccountsError && <p className="monitor-session-error" role="alert">发布账号读取失败：{publishAccountsError}</p>}
              <PublishTargetPicker
                accounts={publishAccounts || []}
                value={publishTargets}
                onChange={onPublishTargetsChange}
                disabled={publishTargetsLoading || !!publishTargetsError || publishAccountsLoading}
              />
            </>}
        </Field>
      </div>}
      <div className="monitor-checks">
        {editing && <Checkbox label="启用频道监控" checked={draft.enabled} onChange={event => set('enabled', event.target.checked)} />}
        <Checkbox label="发现新视频时自动建任务" checked={draft.auto_job} onChange={event => set('auto_job', event.target.checked)} />
        <Checkbox label="采集普通视频" checked={draft.include_videos} onChange={event => set('include_videos', event.target.checked)} />
        <Checkbox label="采集短视频" checked={draft.include_shorts} onChange={event => set('include_shorts', event.target.checked)} />
        <Checkbox label="自动进行唱检" checked={draft.singing_detect} onChange={event => set('singing_detect', event.target.checked)} />
        <Checkbox label="自动生成封面" checked={draft.cover_generate} onChange={event => set('cover_generate', event.target.checked)} />
      </div>
    </div>
  );
}

export default function MonitorPage() {
  const runtimeAvailability = useSyncExternalStore(
    subscribeRuntimeAvailability,
    getRuntimeAvailability,
    getRuntimeAvailability,
  );
  const domainAvailable = runtimeAvailability.initialized ? isDomainAvailable('daemons') : null;
  // publishers 是付费域：可能没装，也可能装了没启动。内核快照里它不是 active 时，
  // 发布目标这一整块（筛选器、卡片脚注、"未绑定"标签）都不该出现——不是"没绑定"，
  // 而是这个能力不在。状态来自内核推送，前端不轮询。
  const publishersAvailable = publishTargetsVisible(runtimeAvailability);
  const [channels, setChannels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pollStatus, setPollStatus] = useState(null);
  const [busyIds, setBusyIds] = useState(() => new Set());
  const [dialog, setDialog] = useState(null);
  const [draft, setDraft] = useState(() => freshDraft());
  const [probe, setProbe] = useState(null);
  const [probing, setProbing] = useState(false);
  const probeGeneration = useRef(0);
  const [saving, setSaving] = useState(false);
  const [probeError, setProbeError] = useState('');
  const [formError, setFormError] = useState('');
  const [removeTarget, setRemoveTarget] = useState(null);
  const [videoPanels, setVideoPanels] = useState({});
  const videoRequests = useRef(new Set());
  const [jobs, setJobs] = useState([]);
  const [jobsStatus, setJobsStatus] = useState('loading');
  const [videoTaskDialog, setVideoTaskDialog] = useState(null);
  const [videoTaskCatalog, setVideoTaskCatalog] = useState(null);
  const [videoTaskLoading, setVideoTaskLoading] = useState(false);
  const [videoTaskError, setVideoTaskError] = useState('');
  const videoTaskGeneration = useRef(0);
  const [sessionAccounts, setSessionAccounts] = useState([]);
  const [sessionAccountsLoading, setSessionAccountsLoading] = useState(false);
  const [sessionAccountsError, setSessionAccountsError] = useState('');
  const [publishBindings, setPublishBindings] = useState([]);
  const [publishBindingsLoading, setPublishBindingsLoading] = useState(false);
  const [publishBindingsError, setPublishBindingsError] = useState('');
  const [publishBindingsLoaded, setPublishBindingsLoaded] = useState(false);
  const [knownTermDomains, setKnownTermDomains] = useState([]);
  const [publishTargetFilter, setPublishTargetFilter] = useState('');
  const [taskTypeFilter, setTaskTypeFilter] = useState('');
  const [publishTargets, setPublishTargets] = useState([]);
  const [publishTargetsLoading, setPublishTargetsLoading] = useState(false);
  const [publishTargetsError, setPublishTargetsError] = useState('');
  const [taskCatalog, setTaskCatalog] = useState(null);
  const [taskCatalogLoading, setTaskCatalogLoading] = useState(false);
  const [taskCatalogError, setTaskCatalogError] = useState('');

  const refreshPublishData = useCallback(async () => {
    setPublishBindingsLoading(true);
    setSessionAccountsLoading(true);
    setPublishBindingsError('');
    setSessionAccountsError('');
    try {
      const response = await fetch('/api/component-batch-three');
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
      const errors = result.errors || [];
      const accountsError = errors.find(item => item.source === 'accounts')?.error || '';
      const bindingsError = errors.find(item => item.source === 'bindings')?.error || '';
      const jobsError = errors.find(item => item.source === 'jobs')?.error || '';
      const termsError = errors.find(item => item.source === 'terms')?.error || '';
      setSessionAccounts(Array.isArray(result.accounts) ? result.accounts : []);
      setPublishBindings(Array.isArray(result.bindings) ? result.bindings : []);
      if (!termsError) {
        const termDomains = (Array.isArray(result.terms) ? result.terms : []).flatMap(row => {
          const term = row?.data && typeof row.data === 'object' ? row.data : row;
          return Array.isArray(term?.domains) ? term.domains : [];
        }).map(value => String(value || '').trim()).filter(Boolean);
        setKnownTermDomains([...new Set(termDomains)]);
      }
      if (Array.isArray(result.jobs) && !jobsError) {
        setJobs(result.jobs);
        setJobsStatus('ready');
      } else {
        setJobsStatus('error');
      }
      setSessionAccountsError(accountsError || (!Array.isArray(result.accounts) ? '账号数据格式无效' : ''));
      setPublishBindingsError(bindingsError || (!Array.isArray(result.bindings) ? '绑定数据格式无效' : ''));
    } catch (reason) {
      const message = reason.message || String(reason);
      setJobsStatus('error');
      setSessionAccountsError(message);
      setPublishBindingsError(message);
    } finally {
      setPublishBindingsLoading(false);
      setSessionAccountsLoading(false);
      setPublishBindingsLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!videoTaskDialog) return undefined;
    const controller = new AbortController();
    let current = true;
    setVideoTaskCatalog(null);
    setVideoTaskLoading(true);
    setVideoTaskError('');
    fetch('/api/task-create-data', { signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
        if (!Array.isArray(result.pipelines)) throw new Error('管线声明格式无效');
        return result;
      })
      .then(result => { if (current) setVideoTaskCatalog(result); })
      .catch(reason => { if (current && reason.name !== 'AbortError') setVideoTaskError(reason.message || String(reason)); })
      .finally(() => { if (current) setVideoTaskLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [videoTaskDialog]);

  const createTaskForVideo = useCallback(video => setVideoTaskDialog({ video, generation: ++videoTaskGeneration.current }), []);
  const submitVideoTask = useCallback(async payload => {
    const response = await fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation: 'submit', ...payload }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    return payload.source_file ? result : { ...result, video_url: result.video_url || payload.video_url };
  }, []);
  const recordCreatedVideoTask = useCallback(job => {
    setJobs(current => [job, ...current.filter(item => item.job_id !== job.job_id)]);
  }, []);

  const savePublishBindingsLocally = useCallback((channelId, targets) => {
    setPublishBindings(current => {
      const remaining = current.filter(row =>
        (row.data?.data?.channel_id || row.data?.channel_id || row.channel_id) !== channelId,
      );
      return targets.length ? [...remaining, { channel_id: channelId, targets }] : remaining;
    });
  }, []);

  const refresh = useCallback(async ({ quiet = false, onQuietError } = {}) => {
    if (domainAvailable == null) return;
    if (!quiet) {
      setRefreshing(true);
      setError('');
      setNotice('');
      setPollStatus(null);
    }
    if (!domainAvailable) {
      setChannels([]);
      setPublishBindingsLoaded(false);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      const data = await invokeHandler('daemons.channels', {}, 'Ephemeral', 30);
      if (!Array.isArray(data)) throw new Error('daemons.channels 未返回频道列表');
      setChannels(data);
      if (!quiet) setError('');
    } catch (reason) {
      if (quiet && onQuietError) onQuietError(reason);
      else setError(reason.message || String(reason));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [domainAvailable]);

  useEffect(() => { if (domainAvailable != null) refresh(); }, [domainAvailable, refresh]);

  useEffect(() => {
    if (domainAvailable !== true || publishBindingsLoaded) return;
    setPublishBindingsLoaded(true);
    void refreshPublishData();
  }, [domainAvailable, publishBindingsLoaded, refreshPublishData]);

  const refreshPage = () => {
    void refresh();
    if (domainAvailable === true) void refreshPublishData();
  };

  useEffect(() => {
    if (!dialog) return undefined;
    const controller = new AbortController();
    let current = true;
    setTaskCatalog(null);
    setTaskCatalogLoading(true);
    setTaskCatalogError('');
    fetch('/api/task-create-data', { signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'HTTP ' + response.status);
        if (!Array.isArray(result.pipelines)) throw new Error('管线声明格式无效');
        return result;
      })
      .then(result => {
        if (!current) return;
        setTaskCatalog(result);
        setDraft(previous => {
          const pipelines = result.pipelines || [];
          const selected = pipelines.find(item => item.id === previous.task_type)
            || pipelines.find(item => item.id === 'video_translate')
            || pipelines[0];
          return {
            ...previous,
            task_type: selected?.id || '',
            target_lang: targetLangFor(selected, previous.target_lang),
          };
        });
      })
      .catch(reason => {
        if (current && reason.name !== 'AbortError') setTaskCatalogError(reason.message || String(reason));
      })
      .finally(() => {
        if (current) setTaskCatalogLoading(false);
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [dialog?.mode]);

  useEffect(() => {
    if (dialog?.mode !== 'edit') return;
    setPublishTargets(readChannelPublishTargets(publishBindings, dialog.channel.channel_id));
    setPublishTargetsLoading(publishBindingsLoading || (domainAvailable === true && !publishBindingsLoaded));
    setPublishTargetsError(publishBindingsError);
  }, [dialog?.mode, dialog?.channel?.channel_id, publishBindings, publishBindingsLoading, publishBindingsLoaded, publishBindingsError, domainAvailable]);

  const enabledCount = useMemo(() => channels.filter(channel => asBool(channel.enabled, true)).length, [channels]);
  const domainOptions = useMemo(() => [...new Set([
    ...knownTermDomains,
    ...channels.map(channel => String(channel.domain || '').trim()).filter(Boolean),
  ])].sort((left, right) => left.localeCompare(right, 'zh-CN')), [channels, knownTermDomains]);
  const publishDataPending = publishBindingsLoading || (domainAvailable === true && !publishBindingsLoaded);

  const targetsByChannel = useMemo(() => new Map(channels.map(channel => [
    channel.channel_id,
    readChannelPublishTargets(publishBindings, channel.channel_id),
  ])), [channels, publishBindings]);
  const accountByKey = useMemo(() => new Map(sessionAccounts.map(account => [account.key, account])), [sessionAccounts]);
  const publishTargetIds = useMemo(() => [...new Set(
    [...targetsByChannel.values()].flatMap(targets => targets.map(target => target.connection_id).filter(Boolean)),
  )].sort(), [targetsByChannel]);
  const publishTargetLabel = key => {
    const account = accountByKey.get(key);
    if (!account) return key;
    const platform = publisherText(PLATFORM_LABELS[account.platform] || account.platform, '平台未知');
    const accountName = publisherText(account.name || account.account_id, key);
    return [platform, accountName].filter(Boolean).join(' · ') || key;
  };
  const publishTargetOptions = useMemo(() => [
    { value: '', label: '全部发布目标' },
    { value: '__unbound__', label: '未绑定发布目标' },
    ...publishTargetIds.map(key => ({ value: key, label: publishTargetLabel(key) })),
  ], [publishTargetIds, sessionAccounts]);
  const taskTypeIds = useMemo(() => [...new Set(
    channels.map(channel => String(channel.task_type || 'video_translate').trim()).filter(Boolean),
  )].sort(), [channels]);
  const taskTypeOptions = useMemo(() => [
    { value: '', label: '全部任务类型' },
    ...taskTypeIds.map(id => ({
      value: id,
      label: taskCatalog?.pipelines?.find(pipeline => pipeline.id === id)?.label || id,
    })),
  ], [taskTypeIds, taskCatalog]);
  const filteredChannels = useMemo(() => channels.filter(channel => {
    const targetFilter = effectivePublishFilter(runtimeAvailability, publishTargetFilter);
    if (taskTypeFilter && (channel.task_type || 'video_translate') !== taskTypeFilter) return false;
    if (!targetFilter) return true;
    const targets = targetsByChannel.get(channel.channel_id) || [];
    if (targetFilter === '__unbound__') return targets.length === 0;
    return targets.some(target => target.connection_id === targetFilter);
  }), [channels, publishTargetFilter, runtimeAvailability, taskTypeFilter, targetsByChannel]);

  useEffect(() => {
    if (!publishersAvailable && publishTargetFilter) setPublishTargetFilter('');
  }, [publishersAvailable, publishTargetFilter]);

  useEffect(() => {
    if (publishTargetFilter && publishTargetFilter !== '__unbound__' && !publishTargetIds.includes(publishTargetFilter)) {
      setPublishTargetFilter('');
    }
  }, [publishTargetFilter, publishTargetIds]);

  useEffect(() => {
    if (taskTypeFilter && !taskTypeIds.includes(taskTypeFilter)) setTaskTypeFilter('');
  }, [taskTypeFilter, taskTypeIds]);

  const setBusy = useCallback((channelId, value) => {
    setBusyIds(current => {
      const next = new Set(current);
      if (value) next.add(channelId);
      else next.delete(channelId);
      return next;
    });
  }, []);

  const loadDiscoveredVideos = useCallback(async channelId => {
    if (!channelId || videoRequests.current.has(channelId)) return;
    videoRequests.current.add(channelId);
    setVideoPanels(current => ({
      ...current,
      [channelId]: { ...current[channelId], open: current[channelId]?.open ?? true, loading: true, error: '' },
    }));
    try {
      const data = await invokeHandler('daemons.videos', { channel_id: channelId }, 'Ephemeral', 40);
      if (!Array.isArray(data)) throw new Error('daemons.videos 未返回视频列表');
      const items = [...data].sort((left, right) => Number(videoField(right, 'discovered_at') || 0) - Number(videoField(left, 'discovered_at') || 0));
      setVideoPanels(current => ({
        ...current,
        [channelId]: { ...current[channelId], open: current[channelId]?.open ?? true, loading: false, loaded: true, items, error: '' },
      }));
    } catch (reason) {
      setVideoPanels(current => ({
        ...current,
        [channelId]: { ...current[channelId], open: current[channelId]?.open ?? true, loading: false, error: reason.message || String(reason) },
      }));
    } finally {
      videoRequests.current.delete(channelId);
    }
  }, []);

  const toggleDiscoveredVideos = channel => {
    const channelId = channel.channel_id;
    const current = videoPanels[channelId];
    if (current?.open) {
      setVideoPanels(state => ({ ...state, [channelId]: { ...state[channelId], open: false } }));
      return;
    }
    setVideoPanels(state => ({ ...state, [channelId]: { ...state[channelId], open: true } }));
    if (!current?.loaded && !current?.loading) void loadDiscoveredVideos(channelId);
  };

  const openAdd = () => {
    probeGeneration.current += 1;
    setDialog({ mode: 'add' });
    setDraft(freshDraft());
    setPublishTargets([]);
    setPublishTargetsLoading(false);
    setPublishTargetsError('');
    setProbe(null);
    setProbeError('');
    setFormError('');
    setNotice('');
  };

  const openEdit = channel => {
    probeGeneration.current += 1;
    setDialog({ mode: 'edit', channel });
    setDraft(freshDraft(channel));
    setPublishTargets(readChannelPublishTargets(publishBindings, channel.channel_id));
    setPublishTargetsLoading(publishBindingsLoading || (domainAvailable === true && !publishBindingsLoaded));
    setPublishTargetsError(publishBindingsError);
    setProbe(null);
    setProbeError('');
    setFormError('');
    setNotice('');
  };

  const closeDialog = () => {
    if (saving) return;
    probeGeneration.current += 1;
    setDialog(null);
    setProbe(null);
    setProbeError('');
    setFormError('');
    setProbing(false);
  };

  const changeUrl = value => {
    probeGeneration.current += 1;
    setDraft(current => ({ ...current, channel_input: value }));
    setProbe(null);
    setProbeError('');
    setFormError('');
    setProbing(false);
  };

  const runProbe = useCallback(async url => {
    const generation = ++probeGeneration.current;
    setProbing(true);
    setProbeError('');
    setProbe(null);
    try {
      const result = await invokeHandler('daemons.probe', { url }, 'Ephemeral', 120);
      if (generation !== probeGeneration.current) return;
      if (!result?.ok || !result.probe_id) {
        setProbeError(result?.error || '频道探测失败，未登记');
        return;
      }
      setProbe(result);
      setDraft(current => ({
        ...current,
        channel_name: current.channel_name || result.channel_name || '',
      }));
    } catch (reason) {
      if (generation === probeGeneration.current) setProbeError(reason.message || String(reason));
    } finally {
      if (generation === probeGeneration.current) setProbing(false);
    }
  }, []);

  useEffect(() => {
    if (dialog?.mode !== 'add') return undefined;
    const url = draft.channel_input.trim();
    if (!url) return undefined;

    const timer = setTimeout(() => {
      let parsed;
      try { parsed = new URL(url); }
      catch { setProbeError('请输入有效的 http/https 频道 URL'); return; }
      if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
        setProbeError('请输入有效的 http/https 频道 URL');
        return;
      }
      void runProbe(url);
    }, 650);
    return () => {
      clearTimeout(timer);
      probeGeneration.current += 1;
    };
  }, [dialog?.mode, draft.channel_input, runProbe]);

  const submitDialog = async event => {
    event.preventDefault();
    if (!dialog || saving) return;
    setSaving(true);
    setFormError('');
    try {
      const interval = Math.max(10, Number.parseInt(draft.poll_interval, 10) || 3600);
      const selectedPipeline = taskCatalog?.pipelines?.find(item => item.id === draft.task_type);
      if (draft.auto_job && (!selectedPipeline || taskCatalogLoading)) {
        throw new Error('请等待管线声明加载完成，并选择一个有效的自动任务类型。');
      }
      const target_lang = targetLangFor(selectedPipeline, draft.target_lang);
      const task_type = selectedPipeline?.id || draft.task_type.trim();
      if (dialog.mode === 'add') {
        if (!probe?.probe_id) throw new Error('请先成功探测频道 URL');
        if (channels.some(channel => channel.channel_id === probe.channel_id)) throw new Error('该频道已经登记，请关闭此窗口后编辑已有频道');
        const result = await invokeHandler('daemons.channel_add', {
          channel_input: draft.channel_input.trim(),
          probe_id: probe.probe_id,
          channel_name: draft.channel_name.trim(),
          domain: draft.domain.trim(),
          collection_name: draft.collection_name.trim(),
          auto_job: draft.auto_job,
          task_type,
          target_lang,
          include_videos: draft.include_videos,
          include_shorts: draft.include_shorts,
          singing_detect: draft.singing_detect,
          cover_generate: draft.cover_generate,
          poll_interval: interval,
          max_duration: draft.max_duration_minutes || 'all',
        }, 'Durable', 40);
        if (!result?.ok) {
          if (result?.code === 'probe_expired') setProbe(null);
          throw new Error(result?.error || '频道登记失败');
        }
        if (publishTargets.length) {
          try {
            await invokeHandler('scheduler.channel_targets_edit', {
              channel_id: probe.channel_id,
              targets: publishTargets,
            }, 'Durable', 40);
            savePublishBindingsLocally(probe.channel_id, publishTargets);
          } catch (reason) {
            setDialog(null);
            setProbe(null);
            setNotice(`频道已登记，但发布目标绑定失败：${reason.message || String(reason)}。可在频道编辑中重试绑定。`);
            await refresh({ quiet: true });
            return;
          }
        }
        setNotice(publishTargets.length ? '频道已登记，发布目标已保存' : '频道已登记');
      } else {
        const channel = dialog.channel;
        if (publishTargetsLoading || publishTargetsError) throw new Error('频道发布目标尚未成功读取，暂不能保存设置；关闭并重新打开编辑窗口会自动重试读取。');
        let targetsSaved = false;
        try {
          await invokeHandler('scheduler.channel_targets_edit', {
            channel_id: channel.channel_id,
            targets: publishTargets,
          }, 'Durable', 40);
          targetsSaved = true;
          savePublishBindingsLocally(channel.channel_id, publishTargets);
          await invokeHandler('daemons.channel_edit', {
            channel_id: channel.channel_id,
            values: {
              channel_name: draft.channel_name.trim(),
              domain: draft.domain.trim(),
              collection_name: draft.collection_name.trim(),
              cookie_account: draft.cookie_account.trim(),
              enabled: draft.enabled,
              auto_job: draft.auto_job,
              task_type,
              target_lang,
              include_videos: draft.include_videos,
              include_shorts: draft.include_shorts,
              singing_detect: draft.singing_detect,
              cover_generate: draft.cover_generate,
              poll_interval: interval,
              max_duration_minutes: draft.max_duration_minutes === '' ? null : Number(draft.max_duration_minutes),
            },
          }, 'Durable', 40);
        } catch (reason) {
          if (targetsSaved) throw new Error(`发布目标已保存，但频道设置保存失败：${reason.message || String(reason)}`);
          throw reason;
        }
        setNotice('频道设置和发布目标已保存');
      }
      setDialog(null);
      setProbe(null);
      await refresh({ quiet: true });
    } catch (reason) {
      setFormError(reason.message || String(reason));
    } finally {
      setSaving(false);
    }
  };

  const toggleChannel = async (channel, enabled) => {
    setBusy(channel.channel_id, true);
    setError('');
    try {
      await invokeHandler('daemons.channel_edit', { channel_id: channel.channel_id, values: { enabled } }, 'Durable', 40);
      setNotice(enabled ? '频道监控已启用' : '频道监控已停用');
      await refresh({ quiet: true });
    } catch (reason) {
      setError(reason.message || String(reason));
    } finally {
      setBusy(channel.channel_id, false);
    }
  };

  const pollChannel = async channel => {
    setBusy(channel.channel_id, true);
    setPollStatus({ tone: 'pending', message: `正在轮询 ${channel.channel_name || '该频道'}…` });
    try {
      const result = await invokeHandler('daemons.poll', { channel_id: channel.channel_id }, 'Durable', 240);
      if (result?.ok) setPollStatus({ tone: 'success', message: `轮询完成：近期 ${result.recent ?? 0} 条，新发现 ${result.new ?? 0} 条，自动建任务 ${result.fired ?? 0} 个` });
      else if (result?.cookie_pending) setPollStatus({ tone: 'pending', message: '该频道等待登录态就绪，暂未完成轮询' });
      else if (result?.busy) setPollStatus({ tone: 'pending', message: '该频道正在轮询，请稍后查看结果' });
      else setPollStatus({ tone: 'error', message: result?.error || '频道轮询失败' });
      if (videoPanels[channel.channel_id]?.loaded) {
        const wasOpen = videoPanels[channel.channel_id].open;
        setVideoPanels(current => ({ ...current, [channel.channel_id]: { ...current[channel.channel_id], loaded: false, items: [] } }));
        if (wasOpen) void loadDiscoveredVideos(channel.channel_id);
      }
      await refresh({ quiet: true, onQuietError: reason => setPollStatus({ tone: 'error', message: `轮询后刷新频道状态失败：${reason.message || String(reason)}` }) });
    } catch (reason) {
      setPollStatus({ tone: 'error', message: reason.message || String(reason) });
    } finally {
      setBusy(channel.channel_id, false);
    }
  };

  const removeChannel = async () => {
    if (!removeTarget) return;
    const channel = removeTarget;
    setBusy(channel.channel_id, true);
    setRemoveTarget(null);
    setError('');
    try {
      await invokeHandler('daemons.channel_remove', { channel_id: channel.channel_id }, 'Durable', 40);
      setNotice('频道已移除；已发现的视频历史会保留');
      await refresh({ quiet: true });
    } catch (reason) {
      setError(reason.message || String(reason));
    } finally {
      setBusy(channel.channel_id, false);
    }
  };

  const duplicateChannel = dialog?.mode === 'add' && probe?.channel_id
    ? channels.find(channel => channel.channel_id === probe.channel_id)
    : null;

  return (
    <AtelierShell workspace="工作空间" navigation={<RuntimeNavigation active="monitor" />} activePage="monitor">
      <PageHeading
        title="频道监控"
        description="管理已登记的视频频道、轮询规则与自动任务行为。"
        actions={<div className="monitor-page-actions"><Button onClick={refreshPage} disabled={refreshing || publishDataPending} icon="sliders">{refreshing || publishDataPending ? '读取中…' : '刷新频道'}</Button><Button variant="primary" onClick={openAdd} icon="plus">添加频道</Button></div>}
      />

      {error && <div className="monitor-alert" role="alert">频道监控数据或操作失败：{error}</div>}
      {notice && <div className="monitor-notice" role="status">{notice}</div>}

      {domainAvailable == null ? (
        <Panel className="monitor-unavailable">
          <EmptyState title="正在读取频道监控状态">等待内核域状态观察快照。</EmptyState>
        </Panel>
      ) : domainAvailable === false ? (
        <Panel className="monitor-unavailable">
          <EmptyState title="频道监控当前不可用">此页面依赖 daemons 域；域装配并启动后，频道监控入口会自动显示。</EmptyState>
        </Panel>
      ) : (
        <>
          <Panel className="monitor-overview">
            <div className="monitor-overview-stat"><span>登记频道</span><strong>{loading ? '…' : channels.length}</strong></div>
            <div className="monitor-overview-stat"><span>正在监控</span><strong>{loading ? '…' : enabledCount}</strong></div>
            {publishersAvailable && (
              <div className="monitor-overview-filter">
                <Field label="发布目标">
                  <Select
                    aria-label="按发布目标筛选监控源"
                    value={publishTargetFilter}
                    options={publishTargetOptions}
                    disabled={publishDataPending || !!publishBindingsError}
                    onChange={event => setPublishTargetFilter(event.target.value)}
                  />
                </Field>
              </div>
            )}
            <div className="monitor-overview-filter">
              <Field label="任务类型">
                <Select
                  aria-label="按任务类型筛选监控源"
                  value={taskTypeFilter}
                  options={taskTypeOptions}
                  onChange={event => setTaskTypeFilter(event.target.value)}
                />
              </Field>
            </div>
            <div className="monitor-overview-note">
              {publishDataPending && publishersAvailable && <span className="monitor-source-filter-state" role="status">正在读取发布目标…</span>}
              {publishBindingsError && publishersAvailable && <span className="monitor-source-filter-error" role="alert">发布目标读取失败：{publishBindingsError}</span>}
              {runtimeAvailability.initialized && !publishersAvailable && (
                <span className="monitor-source-filter-state" role="status">发布域未安装或未启动，发布目标相关设置已隐藏。</span>
              )}
              <p
                className={pollStatus ? `monitor-overview-status ${pollStatus.tone}` : undefined}
                title={pollStatus?.message}
                role={pollStatus ? (pollStatus.tone === 'error' ? 'alert' : 'status') : undefined}
                aria-live={pollStatus ? 'polite' : undefined}
              >{pollStatus?.message || '频道平台类型由探测结果识别；设置在保存后由 daemons 域直接读取。'}</p>
            </div>
          </Panel>

          {loading ? (
            <Panel className="monitor-list-state" role="status">正在读取频道监控源…</Panel>
          ) : filteredChannels.length ? (
            <section className="monitor-source-list" aria-label="已登记的频道监控源">
              {filteredChannels.map(channel => {
                const enabled = asBool(channel.enabled, true);
                const busy = busyIds.has(channel.channel_id);
                const videoPanel = videoPanels[channel.channel_id];
                const channelTargets = targetsByChannel.get(channel.channel_id) || [];
                const videoCount = videoPanel?.loaded ? ` · ${videoPanel.items.length}` : '';
                const title = channel.channel_name || channel.channel_id || channel.channel_url || '未命名频道';
                return (
                  <MonitorSourceCard
                    key={channel.channel_id}
                    title={title}
                    sourceType={PLATFORM_LABELS[channel.platform] || channel.platform || '视频频道'}
                    identity={channel.channel_url}
                    status={busy ? '处理中' : enabled ? '监控中' : '已停用'}
                    statusTone={busy ? 'warning' : enabled ? 'success' : 'neutral'}
                    statusAside={(asBool(channel.needs_cookie) || asBool(channel.include_videos, true) || asBool(channel.include_shorts)) && <div className="monitor-source-status-tags" aria-label="频道采集类型">
                      {asBool(channel.needs_cookie) && <Badge tone="warning">需要登录态</Badge>}
                      {asBool(channel.include_videos, true) && <Badge>普通视频</Badge>}
                      {asBool(channel.include_shorts) && <Badge>短视频</Badge>}
                    </div>}
                    facts={[
                      { label: '频道 ID', value: channel.channel_id || '—' },
                      { label: '轮询间隔', value: `${channel.poll_interval || 3600} 秒` },
                      { label: '上次轮询尝试', value: formatTimestamp(channel.last_polled) },
                      { label: '自动建任务', value: asBool(channel.auto_job) ? `开启 · ${channel.task_type || 'video_translate'}` : '关闭' },
                    ]}
                    actions={[
                      { id: 'toggle', label: enabled ? '停用' : '启用', onClick: () => toggleChannel(channel, !enabled), disabled: busy },
                      { id: 'poll', label: busy ? '轮询中…' : '立即轮询', icon: 'arrow', onClick: () => pollChannel(channel), disabled: busy },
                      { id: 'edit', label: '编辑', onClick: () => openEdit(channel), disabled: busy },
                      { id: 'videos', label: `${videoPanel?.open ? '收起' : '查看'}视频${videoCount}`, onClick: () => toggleDiscoveredVideos(channel), expanded: !!videoPanel?.open, controls: `discovered-videos-${encodeURIComponent(channel.channel_id)}` },
                      { id: 'remove', label: '移除', variant: 'danger', onClick: () => setRemoveTarget(channel), disabled: busy },
                    ]}
                    footerContent={publishersAvailable ? (<div className="monitor-publish-targets monitor-publish-targets-footer" aria-label="发布目标">
                      <span className="monitor-publish-targets-label">发布目标</span>
                      {publishDataPending
                        ? <span className="monitor-session-account">读取中…</span>
                        : publishBindingsError
                          ? <span className="monitor-session-account">读取失败</span>
                          : channelTargets.length
                            ? channelTargets.map(target => (
                              <span className="monitor-publish-target-chip" key={target.connection_id} title={target.connection_id}>
                                <Badge>{publishTargetLabel(target.connection_id)}</Badge>
                              </span>
                            ))
                            : <Badge tone="neutral">未绑定</Badge>}
                    </div>) : null}
                    expandedContent={videoPanel?.open && (
                      <section className="monitor-discovered-videos" id={`discovered-videos-${encodeURIComponent(channel.channel_id)}`} aria-label={`${title}发现的视频`}>
                        <header className="monitor-discovered-videos-heading">
                          <strong>发现的视频</strong>
                          {videoPanel.loaded && <span>{videoPanel.items.length} 条记录</span>}
                        </header>
                        {videoPanel.loading ? (
                          <p className="monitor-video-state" role="status">正在读取该频道发现的视频…</p>
                        ) : videoPanel.error ? (
                          <div className="monitor-video-error" role="alert">
                            <span>读取视频记录失败：{videoPanel.error}</span>
                            <Button size="small" onClick={() => void loadDiscoveredVideos(channel.channel_id)}>重试</Button>
                          </div>
                        ) : videoPanel.items?.length ? (
                          <div className="monitor-video-grid">
                            {videoPanel.items.map((video, index) => (
                              <DiscoveredVideo
                                key={videoField(video, 'video_id') || videoField(video, 'url') || video.id || index}
                                video={video}
                                job={findExistingVideoJob(jobs, video)}
                                jobsStatus={jobsStatus}
                                onCreateTask={createTaskForVideo}
                              />
                            ))}
                          </div>
                        ) : (
                          <p className="monitor-video-state">该频道还没有发现视频。点击“立即轮询”后会读取新发现的记录。</p>
                        )}
                      </section>
                    )}
                  >
                    {channel.cookie_account && <div className="monitor-source-tags"><span className="monitor-session-account">已指定采集登录态账号</span></div>}
                  </MonitorSourceCard>
                );
              })}
            </section>
          ) : channels.length ? (
            <Panel className="monitor-empty-panel">
              <EmptyState title="没有匹配的监控源">当前筛选条件下没有符合条件的频道。</EmptyState>
            </Panel>
          ) : (
            <Panel className="monitor-empty-panel">
              <EmptyState title="还没有登记频道">添加频道后，daemons 域会按频道的监控规则发现新视频。</EmptyState>
            </Panel>
          )}
        </>
      )}

      <Modal
        open={!!dialog}
        onClose={closeDialog}
        title={dialog?.mode === 'edit' ? '编辑监控频道' : '添加监控频道'}
        footer={<><Button onClick={closeDialog} disabled={saving}>取消</Button><Button variant="primary" onClick={submitDialog} disabled={probing || saving || (draft.auto_job && (taskCatalogLoading || !taskCatalog?.pipelines?.some(item => item.id === draft.task_type))) || (dialog?.mode === 'edit' && (publishTargetsLoading || !!publishTargetsError || sessionAccountsLoading)) || (dialog?.mode === 'add' && (!probe?.probe_id || !!duplicateChannel))}>{saving ? '保存中…' : dialog?.mode === 'edit' ? '保存设置' : '登记频道'}</Button></>}
      >
        {dialog && <form className="monitor-form" onSubmit={submitDialog}>
          {dialog.mode === 'add' && <>
            <Field label="频道 URL">
              <div className="monitor-probe-input">
                <Input required type="url" value={draft.channel_input} onChange={event => changeUrl(event.target.value)} placeholder="https://www.youtube.com/@channel" />
                {probe?.status === 'verified' && <span className="monitor-probe-indicator verified" aria-label="频道探测成功" title="频道探测成功">✓</span>}
                {probe?.status === 'needs_cookie' && <span className="monitor-probe-indicator needs-cookie" aria-label="频道需要登录态" title="频道需要登录态">!</span>}
              </div>
            </Field>
            {probing && <p className="monitor-probe-help" role="status">正在自动验证频道…</p>}
            {!probing && !probe && !probeError && <p className="monitor-probe-help">输入频道 URL 后将自动验证；验证成功或确认需要登录态后即可登记。</p>}
            {probeError && <p className="monitor-form-error" role="alert">{probeError}</p>}
            {probe && <div className={`monitor-probe-result ${probe.status === 'needs_cookie' ? 'needs-cookie' : ''}`} role="status">
              <Badge tone={probe.status === 'needs_cookie' ? 'warning' : 'success'}>{probe.status === 'needs_cookie' ? '需要登录态，可登记' : '频道已验证'}</Badge>
              <span>{PLATFORM_LABELS[probe.platform] || probe.platform || '视频频道'}</span>
              <strong>{probe.channel_name || probe.channel_id}</strong>
              {probe.status === 'needs_cookie' && <small>{probe.error || '频道可登记；配置登录态后即可正常轮询。'}</small>}
            </div>}
            {duplicateChannel && <p className="monitor-form-error" role="status">该频道已经登记，请关闭此窗口后编辑已有频道。</p>}
          </>}
          {(dialog.mode === 'edit' || probe?.probe_id) && <ChannelSettingsFields
            draft={draft}
            pipelineCatalog={taskCatalog}
            pipelineCatalogLoading={taskCatalogLoading}
            pipelineCatalogError={taskCatalogError}
            onChange={setDraft}
            editing={dialog.mode === 'edit'}
            showPublishTargets={publishersAvailable && (dialog.mode === 'edit' || !!probe?.probe_id)}
            channelPlatform={dialog.channel?.platform || probe?.platform || ''}
            sessionAccounts={sessionAccounts}
            sessionAccountsLoading={sessionAccountsLoading}
            sessionAccountsError={sessionAccountsError}
            publishAccounts={dialog.mode === 'edit' ? sessionAccounts : taskCatalog?.accounts || []}
            publishAccountsLoading={dialog.mode === 'edit' ? sessionAccountsLoading : taskCatalogLoading}
            publishAccountsError={dialog.mode === 'edit' ? sessionAccountsError : taskCatalog?.accounts_error || (!taskCatalog ? taskCatalogError : '')}
            publishTargets={publishTargets}
            onPublishTargetsChange={setPublishTargets}
            publishTargetsLoading={dialog.mode === 'edit' && publishTargetsLoading}
            publishTargetsError={dialog.mode === 'edit' ? publishTargetsError : ''}
            domainOptions={domainOptions}
          />}
          {formError && <p className="monitor-form-error" role="alert">{formError}</p>}
        </form>}
      </Modal>

      <Modal
        open={!!videoTaskDialog}
        onClose={() => setVideoTaskDialog(null)}
        title="创建视频任务"
      >
        {videoTaskLoading && <p className="muted" role="status">正在读取可用管线和发布账号…</p>}
        {videoTaskError && <p className="error-text" role="alert">任务创建数据读取失败：{videoTaskError}</p>}
        {publishersAvailable && videoTaskCatalog?.accounts_error && <p className="muted" role="status">发布账号暂不可用：{videoTaskCatalog.accounts_error}</p>}
        {videoTaskCatalog && <div className="monitor-video-task-modal-content">
          <TaskCreatePanel
            showPublishTargets={publishersAvailable}
            onProbeSource={probeTaskSource}
            onImportSource={importTaskSource}
            key={videoTaskDialog?.generation}
            pipelines={videoTaskCatalog.pipelines || []}
            pipelineRegistry={videoTaskCatalog.pipeline_registry}
            accounts={videoTaskCatalog.accounts || []}
            onSubmit={submitVideoTask}
            onCreated={recordCreatedVideoTask}
            initialVideoUrl={safeVideoUrl(videoField(videoTaskDialog?.video, 'url'))}
            initialChannelId={videoField(videoTaskDialog?.video, 'channel_id')}
          />
        </div>}
      </Modal>

      <ConfirmDialog
        open={!!removeTarget}
        onClose={() => setRemoveTarget(null)}
        onConfirm={removeChannel}
        title="移除频道监控"
        confirmLabel="移除频道"
      >
        <p>确定移除“{removeTarget?.channel_name || removeTarget?.channel_id}”吗？已发现的视频历史会保留。</p>
      </ConfirmDialog>
    </AtelierShell>
  );
}
