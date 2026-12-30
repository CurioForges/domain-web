export async function post(path, data) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const value = await response.json();
  if (!response.ok) throw Object.assign(new Error(value.error || `HTTP ${response.status}`), value);
  return value;
}

/** Invoke a formal page's owner-domain handler and wait for its matching receipt. */
export async function invokeHandler(target, data, messageType, timeoutSeconds = 30, { waitAcrossTimeouts = false } = {}) {
  const sent = await post('/api/handler-call', { target, message_type: messageType, params: {}, data });
  return waitForHandlerResult(sent.operation_id, timeoutSeconds, { waitAcrossTimeouts });
}

export async function waitForHandlerResult(operationId, timeoutSeconds, { waitAcrossTimeouts = false } = {}) {
  try {
    while (true) {
      let result;
      try {
        result = await post('/api/handler-result', { operation_id: operationId, timeout: timeoutSeconds });
      } catch (error) {
        if (waitAcrossTimeouts && error.status === 'timeout') continue;
        throw error;
      }
      const receipt = result.receipt;
      if (!receipt || receipt.status !== 'completed') {
        throw Object.assign(new Error(receipt?.data?.reason || receipt?.error?.message || receipt?.message || '处理器未返回成功终态'), { status: receipt?.status, data: receipt?.data });
      }
      return receipt.data;
    }
  } finally {
    await post('/api/handler-forget', { operation_id: operationId }).catch(() => {});
  }
}
