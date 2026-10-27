import React from 'react';
import { Badge, Progress } from '../ui';

const phaseLabels = {
  awaiting_confirmation: '等待平台确认',
  file_selected: '文件已选择',
  uploading: '平台上传中',
  transferred: '传输完成，等待平台就绪',
  processing: '平台转码／处理中',
  unknown: '正在重新观察上传状态',
  confirmed: '上传已就绪',
  platform_error: '平台报告上传失败',
  confirmation_timeout: '上传确认超时',
  observation_error: '上传状态读取失败',
  stalled: '上传进度停滞，等待诊断',
};

function formatDuration(value) {
  if (value === null || value === undefined || value === '') return '—';
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const whole = Math.floor(seconds);
  return whole < 60 ? `${whole} 秒` : `${Math.floor(whole / 60)} 分 ${whole % 60} 秒`;
}

function formatTimestamp(value) {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0
    ? new Date(seconds * 1000).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
    : '—';
}

function formatBytes(value) {
  if (value === null || value === undefined || value === '') return null;
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = bytes / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(size >= 10 ? 0 : 1)} ${units[unit]}`;
}

function diagnosticText(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  return [value.code, value.message].filter(item => typeof item === 'string' && item).join('：');
}

function formatCount(value) {
  if (value === null || value === undefined || value === '') return '—';
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? String(count) : '—';
}

export function PublishUploadProgress({ upload, detailed = false, waitingForUpload = false }) {
  if (!upload || typeof upload !== 'object') return null;

  const rawPercent = upload.percent;
  const hasPercent = typeof rawPercent === 'number'
    && Number.isFinite(rawPercent) && Number(rawPercent) >= 0 && Number(rawPercent) <= 100;
  const percent = hasPercent ? Number(rawPercent) : undefined;
  const phase = String(upload.phase || 'unknown');
  const tone = ['platform_error', 'observation_error', 'confirmation_timeout'].includes(phase)
    ? 'danger'
    : phase === 'confirmed'
      ? 'success'
      : ['processing', 'uploading', 'transferred', 'stalled'].includes(phase)
        ? 'warning'
        : 'neutral';
  const totalBytes = formatBytes(upload.total_bytes);
  const uploadedBytes = formatBytes(upload.uploaded_bytes);
  const observationError = diagnosticText(upload.observation_error);
  const imageError = diagnosticText(upload.image_error);
  const network = upload.network?.scope === 'candidate_upload_requests' ? upload.network : null;
  const hasNetworkCounts = network && ['started', 'in_flight', 'completed', 'failed', 'untracked']
    .some(key => network[key] !== null && network[key] !== undefined && Number.isFinite(Number(network[key])));

  return <section className={`publish-upload-progress${detailed ? ' detailed' : ''}`} aria-label="平台上传观测">
    <div className="publish-upload-heading">
      <div className="publish-upload-file">
        <strong>上传进度</strong>
        <span title={upload.filename || undefined}>{upload.filename || '文件名未知'}</span>
      </div>
      <Badge tone={tone}>{phaseLabels[phase] || phase}</Badge>
    </div>

    <Progress
      label={hasPercent ? '平台页面进度' : '平台上传进度'}
      value={percent}
      indeterminate={!hasPercent}
      indeterminateLabel="平台未提供可识别百分比"
    />

    <div className="publish-upload-facts">
      <span>总耗时 {formatDuration(upload.elapsed_sec)}</span>
      {upload.idle_sec != null && <span>未推进 {formatDuration(upload.idle_sec)}</span>}
      {detailed && upload.last_progress_at && <span>最近推进 {formatTimestamp(upload.last_progress_at)}</span>}
      <span>心跳 {formatTimestamp(upload.updated_at)}</span>
      {waitingForUpload ? <span>等待上传确认后继续</span> : upload.background === true && <span>后台上传中 · 正在继续填写发布信息</span>}
      {upload.file_selected === true && <span>文件已选择</span>}
      {totalBytes !== null && <span>文件大小 {totalBytes}</span>}
      {uploadedBytes !== null && <span>{upload.uploaded_bytes_source === 'platform_ui_approximate' ? '平台估算已上传约 ' : '已传输 '}{uploadedBytes}</span>}
      {upload.percent_source === 'platform_ui' && hasPercent && <span>来源：平台界面</span>}
    </div>

    {upload.status_text && <p className="publish-upload-status-text">{upload.status_text}</p>}
    {detailed && upload.url && <p className="publish-upload-url"><span>页面地址</span><code>{upload.url}</code></p>}
    {detailed && upload.image && <p className="publish-upload-evidence">
      <span>已保存上传快照</span>
      {upload.image_at && <small>截取于 {formatTimestamp(upload.image_at)}</small>}
    </p>}
    {detailed && hasNetworkCounts && <details className="publish-upload-network" open>
      <summary>网络候选请求（诊断）</summary>
      <div className="publish-upload-facts">
        <span>开始 {formatCount(network.started)}</span>
        <span>进行中 {formatCount(network.in_flight)}</span>
        <span>结束 {formatCount(network.completed)}</span>
        <span>失败 {formatCount(network.failed)}</span>
        <span>未关联 {formatCount(network.untracked)}</span>
      </div>
      <small>候选请求计数只用于诊断，不表示上传成功，也不表示已传输字节。</small>
    </details>}
    {observationError && <p className="publish-upload-error">上传状态观测：{observationError}</p>}
    {imageError && <p className="publish-upload-error">截图保存失败：{imageError}</p>}
    <p className="publish-upload-footnote">上传进度来自平台页面观测；100% 不代表发布任务已经完成。</p>
  </section>;
}
