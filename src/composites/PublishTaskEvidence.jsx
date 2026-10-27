import React, { useEffect, useRef, useState } from 'react';
import { Button } from '../ui';
import { PublishRetryAction } from './PublishRetryAction.jsx';

const terminalStates = new Set(['succeeded', 'done', 'failed', 'cancelled', 'interrupted', 'needs_human']);
const timestamp = value => Number(value) > 0
  ? new Date(Number(value) * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  : '—';
const diagnostic = value => typeof value === 'string' ? value
  : [value?.code, value?.message].filter(Boolean).join('：');

/** Read-only evidence viewer. The caller supplies the existing RPC transport. */
export function PublishTaskEvidence({ task, onLoad, onRetry, busy=false }) {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const taskId = task?.task_id;
  useEffect(() => {
    sequence.current++;
    setResult(null); setLoading(false); setError('');
    return () => { sequence.current++; };
  }, [taskId]);

  if (!taskId || task.kind !== 'publish' || (!terminalStates.has(task.status) && !task.terminal_evidence)) return null;
  const evidence = result ? result.evidence : task.terminal_evidence;
  const fallback = evidence?.source === 'last_upload_snapshot';
  const terminalPage = evidence?.source === 'terminal_page';
  const image = result?.image;
  const imageUrl = image?.mime_type === 'image/png' && typeof image.base64 === 'string' && image.base64
    ? `data:image/png;base64,${image.base64}` : null;

  async function load() {
    if (loading || !onLoad) return;
    const request = ++sequence.current;
    setLoading(true); setError('');
    try {
      const value = await onLoad(taskId);
      if (request !== sequence.current) return;
      if (!value || value.task_id !== taskId) throw new Error('截图接口返回的任务 ID 不一致');
      if (value.image && (value.image.mime_type !== 'image/png' || typeof value.image.base64 !== 'string' || !value.image.base64)) {
        throw new Error('截图接口未返回有效 PNG 图片');
      }
      setResult(value);
      if (value.error) setError(value.error.code === 'EVIDENCE_EXPIRED' ? '截图已过期或已被清理。' : diagnostic(value.error));
    } catch (reason) {
      if (request === sequence.current) {
        const message = reason?.message || String(reason);
        setError(/TargetInvalid|target_invalid|unknown.handler|处理器不存在/i.test(message)
          ? '截图读取入口暂不可用，请等待发布域更新后重新读取。' : message);
      }
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }

  return <section className="publish-terminal-evidence">
    <div className="publish-evidence-heading"><h3>{fallback ? '最后上传快照' : '终态截图'}</h3>
      <Button size="small" disabled={loading || !onLoad} onClick={load}>{loading ? '正在读取…' : result ? '重新读取截图' : '查看截图'}</Button>
    </div>
    {evidence ? <>
      <p>{terminalPage ? '任务结束时的平台页面' : fallback ? '最后上传时的页面快照（非任务终态画面）' : '终态截图暂不可用'}</p>
      <dl className="publish-task-detail-grid">
        <div><dt>拍摄时间</dt><dd>{timestamp(evidence.captured_at)}</dd></div>
        <div><dt>记录时间</dt><dd>{timestamp(evidence.observed_at)}</dd></div>
        <div><dt>任务状态</dt><dd>{evidence.task_status || '—'}</dd></div>
        <div><dt>任务阶段</dt><dd>{evidence.stage || '—'}</dd></div>
      </dl>
      {evidence.error && <p className="publish-upload-error">截图采集：{diagnostic(evidence.error)}</p>}
    </> : <p>此任务尚无已保存的终态截图；历史任务可能没有截图记录。</p>}
    {error && <p className="publish-upload-error" role="alert">{error}</p>}
    {imageUrl && <img className="publish-terminal-image" src={imageUrl} alt={fallback ? '最后上传时的平台页面快照' : '发布任务结束时的平台页面截图'}/>}
    {result && !imageUrl && !error && <p>当前记录没有可读取的截图。</p>}
    <PublishRetryAction task={task} onRetry={onRetry} busy={busy}/>
    <p className="publish-upload-footnote">截图供人工核查，发布结果以平台和任务实际状态为准。</p>
  </section>;
}
