async function post(path, data) {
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
export async function invokeHandler(target, data, messageType, timeoutSeconds = 30) {
  const sent = await post('/api/handler-call', { target, message_type: messageType, params: {}, data });
  try {
    const result = await post('/api/handler-result', { message_id: sent.message_id, timeout: timeoutSeconds });
    return result.receipt.data;
  } finally {
    await post('/api/handler-forget', { message_id: sent.message_id }).catch(() => {});
  }
}
