import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AtelierShell,
  Badge,
  Button,
  Icon,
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
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [busyJobs, setBusyJobs] = useState(() => new Set());
  const [selected, setSelected] = useState(null);
  const [inspection, setInspection] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [resultJob, setResultJob] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createData, setCreateData] = useState(null);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState('');
  const request = useRef({ controller: null, inFlight: false });
  const detailRequest = useRef(null);
  const createRequest = useRef(null);

  const refresh = useCallback(async ({ quiet = false } = {}) => {
    if (request.current.inFlight) return;
    const controller = new AbortController();
    request.current = { controller, inFlight: true };
    if (!quiet) setRefreshing(true);
    try {
      const value = await requestJson('/api/component-data', { signal: controller.signal });
      if (!controller.signal.aborted) {
        setSnapshot(value);
        setError('');
      }
    } catch (reason) {
      if (reason.name !== 'AbortError') setError(reason.message);
    } finally {
      if (request.current.controller === controller) request.current = { controller: null, inFlight: false };
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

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
    refresh();
    const timer = window.setInterval(() => refresh({ quiet: true }), 5000);
    return () => {
      window.clearInterval(timer);
      request.current.controller?.abort();
      detailRequest.current?.abort();
      createRequest.current?.abort();
    };
  }, [refresh]);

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
      return [job.job_id, job.video_url, job.title, job.task_type, job.pipeline, job.target_lang]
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
    try {
      await requestJson('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation, job_id: job.job_id }),
      });
      await refresh({ quiet: true });
    } finally {
      setBusyJobs(current => {
        const next = new Set(current);
        next.delete(job.job_id);
        return next;
      });
    }
  }, [refresh]);

  const openDetails = useCallback(async job => {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setSelected(job);
    setInspection(null);
    setDetailError('');
    setDetailLoading(true);
    try {
      const detail = await requestJson(`/api/component-data?job_id=${encodeURIComponent(job.job_id)}`, { signal: controller.signal });
      if (!controller.signal.aborted) {
        setSelected(detail.jobs?.find(item => item.job_id === job.job_id) || job);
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

      <Modal open={createOpen} onClose={closeCreate} title="新建任务">
        {createLoading && <p className="muted" role="status">正在读取可用管线和发布账号…</p>}
        {createError && <p className="error-text" role="alert">任务创建数据读取失败：{createError}</p>}
        {createData?.accounts_error && <p className="muted" role="status">发布账号暂不可用：{createData.accounts_error}</p>}
        {createData && <div className="jobs-create-modal-content"><TaskCreatePanel pipelines={createData.pipelines || []} pipelineRegistry={createData.pipeline_registry} accounts={createData.accounts || []} onSubmit={submit} /></div>}
      </Modal>

      <section className="jobs-list-section" aria-label="任务列表">
        <Panel className="jobs-toolbar">
          <div className="jobs-filters">
            <label className="jobs-search">
              <span>搜索任务</span>
              <input className="input" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="任务 ID、视频地址或管线" />
            </label>
            <label className="jobs-status-filter">
              <span>执行状态</span>
              <Select value={status} options={STATUS_OPTIONS} onChange={event => setStatus(event.target.value)} />
            </label>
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
                pipelineLabel={pipelineNames.get(job.task_type || job.pipeline)}
                busy={busyJobs.has(job.job_id)}
                selected={selected?.job_id === job.job_id}
                onAction={actOnJob}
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
    </AtelierShell>
  );
}
