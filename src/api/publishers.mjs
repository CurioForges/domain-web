async function postJson(path, payload) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(value.error || ('HTTP ' + response.status));
    Object.assign(error, value, { httpStatus: response.status });
    throw error;
  }
  return value;
}

function receiptError(receipt) {
  const detail = receipt.error || receipt.data?.error || receipt.message || receipt.data?.message;
  if (detail && typeof detail === 'object') {
    const code = detail.code ? String(detail.code) + ': ' : '';
    return code + (detail.message || JSON.stringify(detail));
  }
  return String(detail || ('消息执行失败：' + (receipt.status || '未知状态')));
}

/** Send once, then keep waiting on that message id across wait timeouts. */
export async function invokePublisherHandler(handler, data = {}, messageType = 'Ephemeral') {
  const sent = await postJson('/api/handler-call', {
    target: 'publishers.' + handler,
    message_type: messageType,
    params: {},
    data,
  });
  let terminal = false;
  try {
    while (true) {
      let result;
      try {
        result = await postJson('/api/handler-result', { operation_id: sent.operation_id, timeout: 25 });
      } catch (error) {
        if (error.httpStatus === 504 && error.status === 'timeout') continue;
        throw error;
      }

      const receipt = result.receipt;
      if (!receipt) throw new Error('处理器没有返回回执。');
      terminal = true;
      if (receipt.status !== 'completed') throw new Error(receiptError(receipt));
      return receipt.data;
    }
  } finally {
    if (terminal) {
      await postJson('/api/handler-forget', { operation_id: sent.operation_id }).catch(() => {});
    }
  }
}
