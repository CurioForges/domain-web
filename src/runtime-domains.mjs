/**
 * 域可用性以内核为准。
 *
 * 数据来源是 `/api/assembly`（内部就是 `QueryRuntime`），每次请求都真的问内核；
 * 前端不再维护硬编码域名单，也不再把"快照里没出现"推导成"域无效"。
 * SSE 的 `DomainStateSnapshot` 只用来把已知域的状态就地刷新，不引入新的域。
 */
const runtimeAvailabilityListeners = new Set();

let inFlight = null;
let runtimeAvailability = {
  initialized: false,
  loading: false,
  domains: [],
  error: '',
};

function publish(next) {
  runtimeAvailability = next;
  for (const listener of runtimeAvailabilityListeners) listener();
}

export function getRuntimeAvailability() {
  return runtimeAvailability;
}

export function subscribeRuntimeAvailability(listener) {
  runtimeAvailabilityListeners.add(listener);
  if (!runtimeAvailability.initialized && !inFlight) void refreshRuntimeAvailability();
  return () => runtimeAvailabilityListeners.delete(listener);
}

/** 主动问内核一次：页面挂载、域操作之后、收到状态推送时都可调用。 */
export function refreshRuntimeAvailability(signal) {
  if (inFlight) return inFlight;
  publish({ ...runtimeAvailability, loading: true, error: '' });
  inFlight = fetch('/api/assembly', { signal })
    .then(async response => {
      if (!response.ok) throw new Error(`装配查询失败（${response.status}）`);
      const data = await response.json();
      const domains = (data.domains || []).map(domain => ({
        ...domain,
        status: String(domain.status || '').toLowerCase(),
      }));
      publish({ initialized: true, loading: false, domains, error: '' });
    })
    .catch(error => {
      if (error?.name === 'AbortError') return;
      publish({ ...runtimeAvailability, loading: false, error: error?.message || '装配查询失败' });
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/**
 * 内核报告 active 才算可用。
 * 还没问过内核时不做否定判断（返回 true），避免页面在首帧闪一下"域不可用"。
 */
export function isDomainAvailable(domainId) {
  if (!runtimeAvailability.initialized) return true;
  const domain = runtimeAvailability.domains.find(item => item.domain_id === domainId);
  return String(domain?.status || '').toLowerCase() === 'active';
}

/** 状态推送只刷新已有域的状态与实例号；未知域忽略，等下一次问内核。 */
export function acceptRuntimeSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.domains) || !snapshot.domains.length) return false;
  const states = new Map(snapshot.domains.map(domain => [domain.domain_id, domain]));
  let changed = false;
  const domains = runtimeAvailability.domains.map(domain => {
    const state = states.get(domain.domain_id);
    if (!state) return domain;
    const status = String(state.status || '').toLowerCase();
    const instanceId = state.instance_id ?? domain.instance_id;
    if (status === domain.status && instanceId === domain.instance_id) return domain;
    changed = true;
    return { ...domain, status, instance_id: instanceId };
  });
  if (changed) publish({ ...runtimeAvailability, domains });
  return changed;
}
