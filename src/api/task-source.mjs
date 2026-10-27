import { invokeHandler } from './handler-call.mjs';

/** Metadata-only owner probe; never downloads media or creates a scheduler job. */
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
  if (!result || typeof result.ok !== 'boolean') throw new Error('视频源探测未返回有效的验证结果');
  if (!result.ok) {
    const detail = result.error;
    throw new Error([detail?.code, detail?.message].filter(Boolean).join('：') || '视频源验证失败');
  }
  if (!['local', 'remote'].includes(result.kind) || typeof result.source !== 'string' || !result.source.trim()) {
    throw new Error('视频源探测返回的来源信息不完整');
  }
  return result;
}
