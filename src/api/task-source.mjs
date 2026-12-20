import { invokeHandler, post, waitForHandlerResult } from './handler-call.mjs';

/** Probe media metadata, archiving server-local input before calling Engines. */
export async function probeTaskSource(source) {
  let result;
  const options = { waitAcrossTimeouts: true };
  try {
    if (/^https?:\/\//i.test(source)) {
      result = await invokeHandler('engines.probe_source', { source }, 'Ephemeral', 60, options);
    } else {
      const { message_id } = await post('/api/task-source/probe', { source });
      result = await waitForHandlerResult(message_id, 60, options);
    }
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
