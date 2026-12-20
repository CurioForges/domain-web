import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Panel, Field, Input, Select, Textarea, Button, Icon, FileUpload } from '../ui';
import { SpecForm } from './SpecForm';
import { PublishTargetPicker } from './PublishTargetPicker';
import { sourceFileName, taskSourceError, taskSourceMetadata } from '../task-source.mjs';
import '../styles/task-create.css';

const durationText = value => {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
};

/** The caller supplies source probing via the existing owner-domain transport. */
export function TaskCreatePanel({ pipelines = [], pipelineRegistry, accounts = [], onSubmit, onCreated, onProbeSource, onImportSource, initialVideoUrl = '', initialChannelId, showPublishTargets = true, disabled = false }) {
  const [pipeline, setPipeline] = useState('');
  const [params, setParams] = useState(null);
  const [raw, setRaw] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [created, setCreated] = useState(null);
  const [probe, setProbe] = useState({ key: '', state: 'idle' });
  const [retry, setRetry] = useState(0);
  const lock = useRef(false);
  const generation = useRef(0);
  const definition = pipelines.find(item => item.id === pipeline) || (!pipeline ? pipelines[0] : null);
  const fields = definition?.create_spec || definition?.fields || [];
  const defaults = { ...Object.fromEntries(fields.filter(field => field.default !== undefined).map(field => [field.name, field.default])), ...definition?.defaults, ...(initialVideoUrl ? { video_url: initialVideoUrl } : {}) };
  const values = params ?? defaults;
  const sourceField = fields.find(field => field.name === 'video_url');
  const fileField = fields.find(field => field.name === 'source_file' && field.type === 'file');
  const targetField = fields.find(field => field.type === 'publish_targets');
  const rawValues = useMemo(() => {
    try { return JSON.parse(raw) || {}; } catch { return {}; }
  }, [raw]);
  const sourceValues = !fields.length && raw !== null ? rawValues : values;
  const sourceUrl = typeof sourceValues.video_url === 'string' ? sourceValues.video_url.trim() : '';
  const sourceFile = sourceValues.source_file;
  const source = sourceFile ?? sourceUrl;
  const syntaxError = taskSourceError(sourceUrl, sourceFile);
  const probeKey = JSON.stringify([definition?.id, sourceUrl, sourceFile?.owner, sourceFile?.virtual_path]);
  const sourceReady = probe.key === probeKey && probe.state === 'valid';
  const currentProbe = probe.key === probeKey ? probe : { state: source ? 'pending' : 'idle' };

  useEffect(() => {
    const request = ++generation.current;
    if (!definition || !source || disabled || importing) {
      setProbe({ key: probeKey, state: 'idle' });
      return;
    }
    if (syntaxError || !onProbeSource) {
      setProbe({ key: probeKey, state: 'invalid', error: syntaxError || '视频源验证暂不可用，请稍后重试' });
      return;
    }
    setProbe({ key: probeKey, state: 'pending' });
    const timer = setTimeout(async () => {
      setProbe({ key: probeKey, state: 'checking' });
      try {
        const metadata = await onProbeSource(source, { pipeline: definition.id });
        if (request === generation.current) setProbe({ key: probeKey, state: 'valid', metadata });
      } catch (reason) {
        if (request === generation.current) setProbe({ key: probeKey, state: 'invalid', error: reason.message || String(reason) });
      }
    }, 650);
    return () => { clearTimeout(timer); generation.current++; };
  }, [probeKey, source, syntaxError, definition?.id, disabled, importing, onProbeSource, retry]);

  const changePipeline = id => { setPipeline(id); setParams(null); setRaw(null); setError(''); setCreated(null); };
  const changeParams = next => { setParams(next); setError(''); setCreated(null); };
  const importSource = async file => {
    setImporting(true); setError(''); setCreated(null);
    try {
      const source_file = await onImportSource(file);
      setParams(current => ({ ...(current ?? values), video_url: '', source_file }));
    } catch (reason) {
      setError(reason.message || String(reason));
    } finally {
      setImporting(false);
    }
  };
  const submit = async event => {
    event.preventDefault();
    if (lock.current || !definition || disabled || importing) return;
    lock.current = true; setBusy(true); setError(''); setCreated(null);
    try {
      const data = fields.length ? values : JSON.parse(raw ?? JSON.stringify(values));
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('参数必须是 JSON 对象');
      const { video_url, source_file, target_lang = 'zh', priority = 5, ...pipeline_params } = data;
      if (!sourceReady) throw new Error('请等待视频源验证通过后再创建任务');
      if (targetField) pipeline_params.publish_to_platform = Boolean(pipeline_params.publish_targets?.length);
      if (!source_file && initialChannelId && video_url.trim() === initialVideoUrl) pipeline_params.channel_id = initialChannelId;
      const taskSource = source_file ? { source_file } : { video_url: probe.metadata.source };
      const job = await onSubmit({ ...taskSource, ...taskSourceMetadata(probe.metadata), target_lang, priority, task_type: definition.id, pipeline_params });
      setCreated(job); onCreated?.(job);
    } catch (reason) { setError(reason.message); }
    finally { lock.current = false; setBusy(false); }
  };
  const sourceFeedback = <div className="task-source-feedback" aria-live="polite">
    {['pending', 'checking'].includes(currentProbe.state) && <p className="muted" role="status">{currentProbe.state === 'pending' ? '等待验证视频源…' : '正在验证视频源…'}</p>}
    {currentProbe.state === 'valid' && <p className="task-source-valid" role="status"><span aria-hidden="true">✓</span> 视频源已验证{currentProbe.metadata?.title && <span> · {currentProbe.metadata.title}</span>}{durationText(currentProbe.metadata?.duration) && <span> · {durationText(currentProbe.metadata.duration)}</span>}</p>}
    {currentProbe.state === 'invalid' && <div className="task-source-failure">{(!sourceField || sourceFile) && <p className="error-text" role="alert">{currentProbe.error}</p>}{onProbeSource && !syntaxError && <Button size="small" disabled={busy || disabled || importing} onClick={() => setRetry(value => value + 1)}>重新验证</Button>}</div>}
  </div>;
  const emptyMessage = !pipelineRegistry ? '正在读取管线状态…' : pipelineRegistry.error || (!pipelineRegistry.owner_active ? '管线域当前未运行' : pipelineRegistry.ready ? '尚无已注册管线。' : '等待管线域推送声明…');

  return <Panel className="batch-panel"><form onSubmit={submit}>
    <header><strong>新建任务</strong><span className="muted">来自管线域声明</span></header>
    <Field label="管线"><Select disabled={disabled || busy || importing || !pipelines.length} value={definition?.id || ''} onChange={event => changePipeline(event.target.value)} options={pipelines.map(item => ({ value: item.id, label: item.label || item.id }))}/></Field>
    {!definition ? <p role={pipelineRegistry?.error ? 'alert' : 'status'} className={pipelineRegistry?.error ? 'error-text' : 'muted'}>{emptyMessage}</p> : <>
      <p className="muted">{definition.id} · v{definition.version || '未声明'}</p>
      {fields.length ? <>
        {(sourceField || fileField) && <div className="task-source-field">
          {sourceField && <div className="task-source-input" aria-live="polite"><Field label={sourceField.label || '视频源'} error={!sourceFile && currentProbe.state === 'invalid' ? currentProbe.error : undefined}><Input aria-label={sourceField.label || '视频源'} required={sourceField.required && !sourceFile} value={values.video_url ?? ''} disabled={busy || disabled || importing || sourceField.readOnly} onChange={event => changeParams({ ...values, video_url: event.target.value, source_file: undefined })}/></Field>{sourceReady && <span className="task-source-check" aria-label="视频源验证成功"><Icon name="check" size={16}/></span>}</div>}
          {fileField && onImportSource && !fileField.readOnly && <FileUpload key={sourceFile?.virtual_path || definition.id} label={fileField.label || '导入本地视频'} accept="video/*" disabled={busy || disabled || importing} onFile={importSource}/>}
          {importing ? <p role="status">正在导入本地视频…</p> : sourceFile && <p>已导入 {sourceFileName(sourceFile)}</p>}
          {sourceFeedback}
        </div>}
        <SpecForm fields={fields.filter(field => field !== targetField && field !== sourceField && field !== fileField && (showPublishTargets || (!field.name.startsWith('publish_') && field.name !== 'collection')))} value={values} onChange={changeParams} disabled={busy || disabled}/>
        {showPublishTargets && targetField && <Field label={targetField.label || '发布目标'}><PublishTargetPicker accounts={accounts} value={values[targetField.name] || []} onChange={targets => changeParams({ ...values, [targetField.name]: targets })} disabled={busy || disabled}/></Field>}
      </> : <Field label="管线参数 · JSON"><p className="muted">此管线只声明了 defaults，未提供 fields。参数由 pipelines.validate 校验。</p><Textarea aria-label="原始管线参数" rows={6} disabled={busy || disabled} value={raw ?? JSON.stringify(values, null, 2)} onChange={event => { setRaw(event.target.value); setError(''); }}/>{sourceFeedback}</Field>}
      <Button type="submit" variant="primary" disabled={disabled || busy || importing || !onSubmit || !sourceReady}>{busy ? '提交中…' : '创建并排队'}</Button>
    </>}
    {error && <p role="alert" className="error-text">{error}</p>}
    {created && <p role="status">{created.deduplicated ? '已存在任务：' : '已建立任务：'}{created.job_id} · 提交时：{created.status}</p>}
  </form></Panel>;
}
