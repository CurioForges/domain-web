function scalar(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  try { return JSON.stringify(value); } catch { return String(value); }
}

/** Normalize publisher DTO fields before rendering them as React children. */
export function publisherText(value, fallback = '—') {
  if (value == null || value === '') return fallback;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(item => publisherText(item, '')).filter(Boolean).join('、') || fallback;
  if (typeof value === 'object') {
    const code = scalar(value.code);
    const message = scalar(value.message);
    if (code || message) return [code, message].filter(Boolean).join('：');
    if (value.error != null) return publisherText(value.error, fallback);
    try { return JSON.stringify(value).slice(0, 1500); } catch { return '[无法显示的数据]'; }
  }
  return String(value);
}

/** Read the current AccountView state, with support for the former login flag. */
export function publisherLoginState(account) {
  const state = account?.login_state;
  if (state === 'valid' || state === 'invalid' || state === 'unknown' || state === 'expired') return state;
  if (account?.status?.logged_in === true) return 'valid';
  if (account?.status?.logged_in === false) return 'invalid';
  return 'unknown';
}
