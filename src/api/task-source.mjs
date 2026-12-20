import { invokeHandler } from './handler-call.mjs';

export async function importTaskSource(file) {
  const query = new URLSearchParams({ name: file.name });
  const response = await fetch(`/api/task-source/import?${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
  return value.source_file;
}

/** Probe a URL or an existing C4 file without importing again. */
export async function probeTaskSource(source) {
  let result;
  try {
    result = await invokeHandler('engines.probe_source', { source }, 'Ephemeral', 60, { waitAcrossTimeouts: true });
  } catch (error) {
    const detail = error.data?.reason || error.data?.error?.message;
    if (detail) throw new Error(detail);
    if (/target.?invalid|目标.*无效|处理器.*不存在/i.test(error.message || '')) throw new Error('视频源验证暂不可用，请确认引擎域已经就绪后重试');
    throw error;
  }
  if (!result.ok) {
    const detail = result.error;
    throw new Error([detail?.code, detail?.message].filter(Boolean).join('：') || '视频源验证失败');
  }
  return result;
}
