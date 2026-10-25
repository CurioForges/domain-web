let cachedDomains = null;
let cachedUntil = 0;
let pending = null;
const runtimeAvailabilityListeners = new Set();
const trackedDomainIds = new Set(['daemons', 'engines', 'publishers']);
let runtimeAvailability = { inactiveDomains: [] };
let runtimeWatchStarted = false;

function publishRuntimeAvailability(domains) {
  const inactiveDomains = [...trackedDomainIds]
    .filter(domainId => !isDomainActive(domains, domainId))
    .sort();
  if (inactiveDomains.length === runtimeAvailability.inactiveDomains.length
    && inactiveDomains.every((domainId, index) => domainId === runtimeAvailability.inactiveDomains[index])) return;
  runtimeAvailability = { inactiveDomains };
  for (const listener of runtimeAvailabilityListeners) listener();
}

/** Share the lightweight-in-practice runtime snapshot across the shell and a page entered at the same time. */
export function readRuntimeDomains() {
  if (pending) return pending;
  if (cachedDomains && Date.now() < cachedUntil) return Promise.resolve(cachedDomains);
  pending = fetch('/api/assembly').then(async response => {
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    if (!Array.isArray(data.domains)) throw new Error('运行域清单格式无效');
    cachedDomains = data.domains;
    cachedUntil = Date.now() + 1500;
    return cachedDomains;
  }).finally(() => { pending = null; });
  return pending;
}

export function isDomainActive(domains, domainId) {
  return (domains || []).some(item => item.domain_id === domainId && String(item.status).toLowerCase() === 'active');
}

export function subscribeRuntimeAvailability(listener) {
  runtimeAvailabilityListeners.add(listener);
  return () => runtimeAvailabilityListeners.delete(listener);
}

export function getRuntimeAvailability() {
  return runtimeAvailability;
}

/** Track settings owners so a registered card is hidden only after the owner is confirmed offline. */
export function trackRuntimeDomains(domainIds) {
  let changed = false;
  for (const value of domainIds || []) {
    const domainId = String(value || '').trim();
    if (!domainId || trackedDomainIds.has(domainId)) continue;
    trackedDomainIds.add(domainId);
    changed = true;
  }
  if (changed && cachedDomains) publishRuntimeAvailability(cachedDomains);
}

/**
 * Keep domain availability across route remounts. UI starts optimistically
 * visible; the delayed first snapshot and later polls notify only when the
 * offline-domain set changes. Failed snapshots retain last-known state.
 */
export function watchRuntimeAvailability() {
  if (runtimeWatchStarted) return;
  runtimeWatchStarted = true;

  const refresh = async () => {
    try {
      const domains = await readRuntimeDomains();
      publishRuntimeAvailability(domains);
    } catch {
      // An unavailable snapshot is not proof that daemons has stopped.
    }
  };

  setTimeout(() => {
    void refresh();
    setInterval(refresh, 5000);
  }, 1500);
}
