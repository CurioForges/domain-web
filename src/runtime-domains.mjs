const runtimeAvailabilityListeners = new Set();
const trackedDomainIds = new Set(['daemons', 'engines', 'pipelines', 'publishers', 'scheduler']);

let latestSnapshot = null;
let runtimeAvailability = {
  initialized: false,
  streamId: null,
  revision: null,
  domains: [],
  inactiveDomains: [],
};

function publishSnapshot(snapshot) {
  const domains = snapshot.domains.map(domain => ({ ...domain }));
  const states = new Map(domains.map(domain => [domain.domain_id, domain]));
  const inactiveDomains = [...trackedDomainIds]
    .filter(domainId => String(states.get(domainId)?.status || '').toLowerCase() !== 'active')
    .sort();

  latestSnapshot = {
    stream_id: snapshot.stream_id,
    revision: snapshot.revision,
    domains,
  };
  runtimeAvailability = {
    initialized: true,
    streamId: snapshot.stream_id,
    revision: snapshot.revision,
    domains,
    inactiveDomains,
  };
  for (const listener of runtimeAvailabilityListeners) listener();
}

/** Accept a complete Kernel observer mirror; transition records are intentionally not used for state. */
export function acceptRuntimeSnapshot(value) {
  if (!value || typeof value.stream_id !== 'string' || !value.stream_id
    || !Number.isFinite(value.revision) || !Array.isArray(value.domains)
    || value.domains.some(domain => !domain || typeof domain.domain_id !== 'string' || typeof domain.status !== 'string')) {
    return false;
  }

  if (latestSnapshot?.stream_id === value.stream_id && value.revision <= latestSnapshot.revision) return false;
  publishSnapshot(value);
  return true;
}

export function subscribeRuntimeAvailability(listener) {
  runtimeAvailabilityListeners.add(listener);
  return () => runtimeAvailabilityListeners.delete(listener);
}

export function getRuntimeAvailability() {
  return runtimeAvailability;
}

/** Settings schemas may introduce new owners after the initial Kernel snapshot. */
export function trackRuntimeDomains(domainIds) {
  let changed = false;
  for (const value of domainIds || []) {
    const domainId = String(value || '').trim();
    if (!domainId || trackedDomainIds.has(domainId)) continue;
    trackedDomainIds.add(domainId);
    changed = true;
  }
  if (!changed || !latestSnapshot) return;

  const states = new Map(latestSnapshot.domains.map(domain => [domain.domain_id, domain]));
  const inactiveDomains = [...trackedDomainIds]
    .filter(domainId => String(states.get(domainId)?.status || '').toLowerCase() !== 'active')
    .sort();
  runtimeAvailability = { ...runtimeAvailability, inactiveDomains };
  for (const listener of runtimeAvailabilityListeners) listener();
}

export function isDomainActive(domains, domainId) {
  return (domains || []).some(item => item.domain_id === domainId && String(item.status).toLowerCase() === 'active');
}
