import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AtelierShell,
  Badge,
  Button,
  Icon,
  Field,
  Input,
  Modal,
  PageHeading,
  Panel,
  RuntimeNavigation,
  Select,
  TaskCard,
  TaskCreatePanel,
  TaskDetailsDrawer,
  TaskResultDrawer,
} from '../../library';
import { invokeHandler } from '../../api/handler-call.mjs';
import { invokePublisherHandler } from '../../api/publishers.mjs';
import { importTaskSource, probeTaskSource } from '../../api/task-source.mjs';
import { sourceFileName } from '../../task-source.mjs';
import { getRuntimeAvailability, subscribeRuntimeAvailability, isDomainAvailable } from '../../runtime-domains.mjs';
import { publisherText } from '../../publishers-view.mjs';
import { publishRetryTargets, retryPublishPayload } from '../../publish-retry.mjs';
import '../../styles/jobs.css';

const STATUS_OPTIONS = [
  { value: '', label: '全部状态' },
  { value: 'idle', label: '待启动' },
  { value: 'queued', label: '排队中' },
  { value: 'running', label: '执行中' },
  { value: 'succeeded', label: '已完成' },
  { value: 'failed', label: '失败' },
  { value: 'cancelled', label: '已取消' },
];

async function requestJson(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function videoForJob(videos, job) {
  return videos.find(video =>
    (video.video_url && video.video_url === job.video_url)
    || (video.url && video.url === job.video_url),
  ) || {};
}

export default function JobsPage() {
  const runtimeAvailability = useSyncExternalStore(
    subscribeRuntimeAvailability,
    getRuntimeAvailability,
    getRuntimeAvailability,
  );
  const monitorAvailable = isDomainAvailable('daemons');
  const publishersAvailable = isDomainAvailable('publishers');
  const publisherInstanceId = runtimeAvailability.domains.find(domain => domain.domain_id === 'publishers')?.instance_id ?? null;
  const schedulerAvailable = isDomainAvailable('scheduler');
  const schedulerInstanceId = runtimeAvailability.domains.find(domain => domain.domain_id === 'scheduler')?.instance_id ?? null;
  const [snapshot, setSnapshot] = useState(null);
  const [schedulerPublishRoutes, setSchedulerPublishRoutes] = useState(null);
  const [publisherAccounts, setPublisherAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [busyJobs, setBusyJobs] = useState(() => new Set());
  const [selected, setSelected] = useState(null);
  const [inspection, setInspection] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [resultJob, setResultJob] = useState(null);
  const [linkedJobId] = useState(() => new URLSearchParams(window.location.search).get('job_id') || '');
  const linkedJobOpened = useRef(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createData, setCreateData] = useState(null);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState('');
  const [retryConfirm, setRetryConfirm] = useState(null);
  const request = useRef({ controller: null, inFlight: false });
  const snapshotRef = useRef(null);
  const publisherAccountsRequested = useRef(false);
  const detailRequest = useRef(null);
  const createRequest = useRef(null);
  useEffect(() => {
    publisherAccountsRequested.current = false;
    setPublisherAccounts([]);
  }, [publishersAvailable, publisherInstanceId]);

  useEffect(() => {
    if (!schedulerAvailable || !runtimeAvailability.initialized) {
      setSchedulerPublishRoutes([]);
      return undefined;
    }
    const controller = new AbortController();
    setSchedulerPublishRoutes(null);
    requestJson('/api/handlers?domain=scheduler', { signal: controller.signal })
      .then(value => {
        if (!controller.signal.aborted) setSchedulerPublishRoutes(Array.isArray(value.routes) ? value.routes : []);
      })
      .catch(reason => {
        if (!controller.signal.aborted && reason.name !== 'AbortError') setSchedulerPublishRoutes(null);
      });
    return () => controller.abort();
  }, [runtimeAvailability.initialized, schedulerAvailable, schedulerInstanceId]);

  const refresh = useCallback(async ({ quiet = false, force = false } = {}) => {
    if (request.current.inFlight) {
      if (!force) return;
      request.current.controller?.abort();
    }
    const controller = new AbortController();
    request.current = { controller, inFlight: true };
    if (!quiet) setRefreshing(true);
    try {
      const value = await requestJson('/api/component-data', { signal: controller.signal });
      if (!controller.signal.aborted) {
        snapshotRef.current=value;
        setSnapshot(value);
        setError('');
        const hasConfiguredPublishTargets = (value.jobs || []).some(job => {
          const params = job.params || job.pipeline_params || {};
          return Array.isArray(params.publish_targets) && params.publish_targets.length > 0;
        });
        if (publishersAvailable && hasConfiguredPublishTargets && !publisherAccountsRequested.current) {
          publisherAccountsRequested.current = true;
          void invokeHandler('publishers.accounts', {}, 'Ephemeral', 30)
            .then(accounts => {
              if (Array.isArray(accounts)) setPublisherAccounts(accounts);
            })
            .catch(() => {});
        }
      }
    } catch (reason) {
      if (reason.name !== 'AbortError') setError(reason.message);
    } finally {
      if (request.current.controller === controller) {
        request.current = { controller: null, inFlight: false };
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [publishersAvailable, publisherInstanceId]);

  const openCreate = useCallback(async () => {
    createRequest.current?.abort();
    const controller = new AbortController();
    createRequest.current = controller;
    setCreateOpen(true);
    setCreateData(null);
    setCreateError('');
    setCreateLoading(true);
    try {
      const value = await requestJson('/api/task-create-data', { signal: controller.signal });
      if (!controller.signal.aborted) setCreateData(value);
    } catch (reason) {
      if (reason.name !== 'AbortError') setCreateError(reason.message);
    } finally {
      if (createRequest.current === controller) {
        createRequest.current = null;
        setCreateLoading(false);
      }
    }
  }, []);

  const closeCreate = useCallback(() => {
    createRequest.current?.abort();
    createRequest.current = null;
    setCreateOpen(false);
    setCreateData(null);
    setCreateError('');
    setCreateLoading(false);
  }, []);

  useEffect(() => {
    if (!schedulerAvailable) {
      setLoading(false);
      setRefreshing(false);
      setCreateOpen(false);
      setCreateLoading(false);
      return undefined;
    }
    // Consume scheduler's committed job events through the existing business stream.
    // Read the full snapshot only on connection/reconnection or explicit refresh.
    const events = new EventSource('/api/events?topics=business');
    const pending = new Map();
    let timer = null, active = true, running = false;
    const schedule = () => {
      if (!active || timer !== null) return;
      timer = window.setTimeout(() => { timer=null; void flush(); }, 180);
    };
    async function flush() {
      if (!active || running || !pending.size) return;
      if (request.current.inFlight) { schedule(); return; }
      running=true;
      const batch=[...pending]; pending.clear();
      const before=snapshotRef.current;
      try {
        if (!before || batch.some(([id,topic])=>topic!=='scheduler/job/deleted'&&!before.jobs.some(j=>j.job_id===id))) {
          await refresh({quiet:true});
          return;
        }
        const updates=await Promise.all(batch.map(async ([id,topic])=>{
          if(topic==='scheduler/job/deleted')return [id,null];
          const data=await requestJson(`/api/component-job-card?job_id=${encodeURIComponent(id)}`);
          return [id,data.job];
        }));
        if(!active)return;
        // A concurrent full snapshot supersedes these reads; requeue the events.
        if(request.current.inFlight||snapshotRef.current!==before) {
          for(const [id,topic] of batch)if(!pending.has(id))pending.set(id,topic);
          return;
        }
        const byId=new Map(updates);
        const value={...before,jobs:before.jobs.map(job=>byId.has(job.job_id)?byId.get(job.job_id):job).filter(Boolean)};
        snapshotRef.current=value;setSnapshot(value);setError('');
      } catch(reason) {
        if(active) { setError(reason.message); await refresh({quiet:true,force:true}); }
      } finally {
        running=false;
        if(active&&pending.size)schedule();
      }
    }
    const onBusiness=event=>{
      try {
        const value=JSON.parse(event.data);
        if(value?.type==='job.changed'&&typeof value.job_id==='string'&&value.topic?.startsWith('scheduler/job/')) {
          pending.set(value.job_id,value.topic);schedule();
        }
      }catch{}
    };
    const onOpen=()=>{if(active)void refresh({quiet:true,force:true});};
    const onError=()=>{if(active&&!snapshotRef.current&&!request.current.inFlight)void refresh({quiet:true});};
    const onVisible=()=>{if(active&&document.visibilityState==='visible')void refresh({quiet:true});};
    events.addEventListener('open',onOpen);
    events.addEventListener('error',onError);
    events.addEventListener('business',onBusiness);
    document.addEventListener('visibilitychange',onVisible);
    window.addEventListener('focus',onVisible);
    return () => {
      active=false;events.close();if(timer!==null)window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',onVisible);
      window.removeEventListener('focus',onVisible);
      request.current.controller?.abort();
      detailRequest.current?.abort();
      createRequest.current?.abort();
    };
  }, [refresh, schedulerAvailable, schedulerInstanceId]);

  const pipelines = snapshot?.pipelines || [];
  const jobs = snapshot?.jobs || [];
  const videos = snapshot?.videos || [];
  const pipelineNames = useMemo(() => new Map(pipelines.map(item => [item.id, item.label || item.id])), [pipelines]);
  const counts = useMemo(() => jobs.reduce((value, job) => {
    value.total += 1;
    value[job.status] = (value[job.status] || 0) + 1;
    return value;
  }, { total: 0 }), [jobs]);
  const visibleJobs = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return jobs.filter(job => {
      if (status && job.status !== status) return false;
      if (!needle) return true;
      return [job.job_id, job.video_url, sourceFileName(job.source_file), job.title, job.task_type, job.pipeline, job.target_lang]
        .some(value => String(value || '').toLocaleLowerCase().includes(needle));
    });
  }, [jobs, query, status]);

  const submit = useCallback(async payload => {
    const result = await requestJson('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation: 'submit', ...payload }),
    });
    await refresh({ quiet: true });
    return result;
  }, [refresh]);

  const actOnJob = useCallback(async (operation, job) => {
    setBusyJobs(current => new Set(current).add(job.job_id));
    setActionError('');
    try {
      await requestJson('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation, job_id: job.job_id }),
      });
      if (operation === 'delete') {
        setSelected(current => current?.job_id === job.job_id ? null : current);
        setResultJob(current => current?.job_id === job.job_id ? null : current);
      }
      await refresh({ quiet: true, force: true });
    } catch (reason) {
      if (operation === 'delete') {
        await refresh({ quiet: true, force: true });
        setActionError(`删除任务未完整完成：${reason.message}。已重新读取列表；任务记录可能已删除，但后续清理失败。`);
      }
      throw reason;
    } finally {
      setBusyJobs(current => {
        const next = new Set(current);
        next.delete(job.job_id);
        return next;
      });
    }
  }, [refresh]);

  const submitPublisherRetries = useCallback(async (job, targets, confirmUnverified) => {
    setBusyJobs(current => new Set(current).add(job.job_id));
    setActionError('');
    try {
      for (const target of targets) {
        const next = await invokePublisherHandler(
          'publish_retry',
          retryPublishPayload(target.task_id, confirmUnverified && !target.allowed),
          'Durable'
        );
        if (!next?.task_id || next.kind !== 'publish') throw new Error('重试接口未返回有效发布任务。');
      }
      await refresh({ quiet: true, force: true });
    } catch (reason) {
      setActionError(`重试发布失败：${reason.message || String(reason)}`);
    } finally {
      setBusyJobs(current => {
        const next = new Set(current);
        next.delete(job.job_id);
        return next;
      });
    }
  }, [refresh]);

  const requestRepublish = useCallback(job => {
    const targets = publishRetryTargets(job);
    if (!targets.length) return actOnJob('republish', job);
    setRetryConfirm({ job, targets });
    return undefined;
  }, [actOnJob]);

  const confirmRepublish = useCallback(() => {
    const pending = retryConfirm;
    if (!pending) return;
    setRetryConfirm(null);
    void submitPublisherRetries(
      pending.job,
      pending.targets,
      pending.targets.some(target => !target.allowed),
    );
  }, [retryConfirm, submitPublisherRetries]);

  const handleTaskAction = useCallback((operation, job) => {
    if (operation === 'republish') return requestRepublish(job);
    return actOnJob(operation, job);
  }, [actOnJob, requestRepublish]);

  const openDetails = useCallback(async job => {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setSelected(job);
    setInspection(null);
    setDetailError('');
    setDetailLoading(true);
    try {
      const detail = await requestJson(`/api/component-job-detail?job_id=${encodeURIComponent(job.job_id)}`, { signal: controller.signal });
      if (!controller.signal.aborted) {
        setSelected(detail.job || job);
        setInspection(detail.inspection || { runs: [], checkpoints: [] });
      }
    } catch (reason) {
      if (reason.name !== 'AbortError') setDetailError(reason.message);
    } finally {
      if (detailRequest.current === controller) {
        detailRequest.current = null;
        setDetailLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!linkedJobId || !snapshot || loading || linkedJobOpened.current) return;
    const job = jobs.find(item => item.job_id === linkedJobId);
    if (!job) return;
    linkedJobOpened.current = true;
    openDetails(job);
    const url = new URL(window.location.href);
    url.searchParams.delete('job_id');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [jobs, linkedJobId, loading, openDetails, snapshot]);

  if (!schedulerAvailable) {
    return (
      <AtelierShell
        workspace="工作空间"
        navigation={<RuntimeNavigation active="jobs" />}
        activePage="jobs"
      >
        <PageHeading title="任务管理" description="任务域当前未上线，此页面会在任务域恢复后自动显示。" />
        <Panel className="jobs-empty">
          <Icon name="layers" size={26} />
          <strong>任务域当前未上线</strong>
          <p>任务管理入口已隐藏；域恢复后页面会自动恢复。</p>
        </Panel>
      </AtelierShell>
    );
  }

  return (
    <AtelierShell
      workspace="工作空间"
      navigation={<RuntimeNavigation active="jobs" />}
      activePage="jobs"
    >
      <PageHeading
        title="任务管理"
        description="按任务管线创建任务，并查看执行状态、进度与结果。"
        actions={<div className="jobs-page-actions"><Button variant="primary" onClick={openCreate} icon="plus">新建任务</Button><Button onClick={() => refresh()} disabled={refreshing} icon="sliders">{refreshing ? '读取中…' : '刷新任务'}</Button></div>}
      />

      {error && <div className="jobs-alert" role="alert">任务数据读取失败：{error}</div>}
      {actionError && <div className="jobs-alert" role="alert">{actionError}</div>}

      <Modal open={createOpen} onClose={closeCreate} title="新建任务">
        {createLoading && <p className="muted" role="status">正在读取可用管线和发布账号…</p>}
        {createError && <p className="error-text" role="alert">任务创建数据读取失败：{createError}</p>}
        {publishersAvailable && createData?.accounts_error && <p className="muted" role="status">发布账号暂不可用：{createData.accounts_error}</p>}
        {createData && <div className="jobs-create-modal-content"><TaskCreatePanel showPublishTargets={publishersAvailable} onProbeSource={probeTaskSource} onImportSource={importTaskSource} pipelines={createData.pipelines || []} pipelineRegistry={createData.pipeline_registry} accounts={createData.accounts || []} onSubmit={submit} /></div>}
      </Modal>

      <section className="jobs-list-section" aria-label="任务列表">
        <Panel className="jobs-toolbar">
          <div className="jobs-filters">
            <Field className="jobs-search" label="搜索任务">
              <Input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="任务 ID、视频地址或管线" />
            </Field>
            <Field className="jobs-status-filter" label="执行状态">
              <Select value={status} options={STATUS_OPTIONS} onChange={event => setStatus(event.target.value)} />
            </Field>
            <div className="jobs-count"><Badge>{counts.total || 0} 个任务</Badge></div>
          </div>
        </Panel>

        {loading && !snapshot ? (
          <Panel className="jobs-empty" aria-busy="true"><Icon name="clock" size={22} />正在读取任务…</Panel>
        ) : !visibleJobs.length ? (
          <Panel className="jobs-empty">
            <Icon name="layers" size={26} />
            <strong>{jobs.length ? '没有符合条件的任务' : '还没有任务'}</strong>
            <p>{jobs.length ? '调整搜索文字或状态筛选条件。' : '通过上方任务创建表单提交第一项任务。'}</p>
            {(status || query) && <Button size="small" onClick={() => { setStatus(''); setQuery(''); }}>清除筛选</Button>}
          </Panel>
        ) : (
          <div className="jobs-card-list" aria-live="polite" aria-busy={refreshing}>
            {visibleJobs.map(job => (
              <TaskCard
                key={job.job_id}
                job={job}
                media={videoForJob(videos, job)}
                publisherAccounts={publisherAccounts}
                showChannel={monitorAvailable}
                showPublishing={publishersAvailable}
                pipelineLabel={pipelineNames.get(job.task_type || job.pipeline)}
                canRepublish={schedulerPublishRoutes?.includes('scheduler.republish') || false}
                canPublishDiscard={schedulerPublishRoutes?.includes('scheduler.publish_discard') || false}
                canDelete={schedulerPublishRoutes?.includes('scheduler.delete') || false}
                publishRoutesKnown={schedulerPublishRoutes !== null}
                busy={busyJobs.has(job.job_id)}
                selected={selected?.job_id === job.job_id}
                onAction={handleTaskAction}
                onOpen={openDetails}
                onOpenResult={setResultJob}
              />
            ))}
          </div>
        )}
      </section>

      <TaskDetailsDrawer
        open={!!selected}
        onClose={() => setSelected(null)}
        job={selected}
        definition={pipelines.find(item => item.id === (selected?.task_type || selected?.pipeline))}
        inspection={inspection}
        loading={detailLoading}
        error={detailError}
        onRefresh={() => selected && openDetails(selected)}
      />
      <TaskResultDrawer job={resultJob} onClose={() => setResultJob(null)} />

      <Modal open={!!retryConfirm} onClose={()=>setRetryConfirm(null)} title="确认重试发布" footer={<>
        <Button onClick={()=>setRetryConfirm(null)}>取消</Button>
        <Button variant="primary" onClick={confirmRepublish}>确认重试</Button>
      </>}>
        {retryConfirm&&<>
          <p>将为以下 {retryConfirm.targets.length} 个发布目标创建新的重试任务；原任务及截图保留。</p>
          <ul>
            {retryConfirm.targets.map(target=><li key={target.task_id}>
              {target.platform} / {publisherText(target.account_name||target.task_id)}
            </li>)}
          </ul>
          {retryConfirm.targets.some(target=>!target.allowed)
            ?<>
              <p className="publish-retry-warning" role="alert">发布域无法确认上次是否已提交：{retryConfirm.targets.filter(target=>!target.allowed).map(target=>target.reason).join('、')}</p>
              <p>继续重试可能造成重复投稿或重复发布；请确认后再继续。</p>
            </>
            :<p>发布域判定上次尚未进入正式提交，可安全重试。</p>}
        </>}
      </Modal>
    </AtelierShell>
  );
}
