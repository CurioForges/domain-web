import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {AtelierShell,Button,DomainAssemblyPanel,PageHeading,RuntimeNavigation,MaintenanceObservations} from '../../library';
import {controlDomain} from '../../domain-control.mjs';
import {getRuntimeAvailability,subscribeRuntimeAvailability} from '../../runtime-domains.mjs';
import {useMaintenanceStream} from '../../maintenance-stream';

const topologyKey = domains => JSON.stringify((domains || [])
  .map(({ domain_id, instance_id, generation, status }) => [domain_id, instance_id ?? null, generation ?? null, status])
  .sort(([left], [right]) => String(left).localeCompare(String(right))));

async function fetchJson(url, signal, init = {}) {
  const response = await fetch(url, { ...init, signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

export default function MaintenancePage() {
  const observations=useMaintenanceStream();
  const runtimeAvailability = useSyncExternalStore(
    subscribeRuntimeAvailability,
    getRuntimeAvailability,
    getRuntimeAvailability,
  );
  const runtimeTopology = useMemo(() => topologyKey(runtimeAvailability.domains), [runtimeAvailability.domains]);
  const [assembly, setAssembly] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const request = useRef(null);
  const loadedTopology = useRef(null);

  const refresh = useCallback(async (force = false) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const snapshot = force
        ? await fetchJson('/api/assembly/refresh', controller.signal, { method: 'POST' })
        : await fetchJson('/api/assembly', controller.signal);
      setAssembly(snapshot);
      setError('');
      loadedTopology.current = topologyKey(getRuntimeAvailability().domains);
    } catch (reason) {
      if (reason.name !== 'AbortError') setError(reason.message);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (loadedTopology.current === null || (runtimeAvailability.initialized && loadedTopology.current !== runtimeTopology)) {
      void refresh();
    }
  }, [refresh, runtimeAvailability.initialized, runtimeTopology]);

  useEffect(() => () => request.current?.abort(), []);

  const operateDomain = useCallback(async (id, action) => {
    await controlDomain(id, action);
    const snapshot = await fetchJson('/api/assembly');
    setAssembly(snapshot);
    setError('');
    loadedTopology.current = topologyKey(getRuntimeAvailability().domains);
  }, []);

  return <AtelierShell workspace="工作空间" navigation={<RuntimeNavigation active="maintenance"/>} activePage="maintenance">
    <PageHeading title="开发维护" description="查看域装配、消息链路与运行观察数据。" actions={<><a className="btn ghost small" href="/handlers">处理器注册表</a><a className="btn ghost small" href="/logs">运行日志</a><Button icon="sliders" onClick={() => void refresh(true)} disabled={loading}>刷新域装配</Button></>}/>
    <div className="maintenance-page-panels">
      <MaintenanceObservations {...observations}/>
      <DomainAssemblyPanel onDomainAction={operateDomain} snapshot={assembly} error={error} loading={loading} refreshInterval={0}/>
    </div>
  </AtelierShell>;
}
