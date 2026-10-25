import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AtelierShell,
  Button,
  DomainAssemblyPanel,
  Icon,
  PageHeading,
  RuntimeNavigation,
} from '../../library';
import { controlDomain } from '../../domain-control.mjs';
import '../../styles/logs.css';

async function fetchJson(url, signal) {
  const response = await fetch(url, { signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

export default function HomePage() {
  const [assembly, setAssembly] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const request = useRef(null);

  const refresh = useCallback(async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    try {
      const snapshot = await fetchJson('/api/assembly', controller.signal);
      setAssembly(snapshot);
      setError('');
    } catch (reason) {
      if (reason.name !== 'AbortError') setError(reason.message);
    } finally {
      if (request.current === controller) request.current = null;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer;
    const poll = async () => {
      if (stopped) return;
      await refresh();
      if (!stopped) timer = setTimeout(poll, 5000);
    };
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
      request.current?.abort();
    };
  }, [refresh]);

  const operateDomain = useCallback(async (id, action) => {
    await controlDomain(id, action);
    const snapshot = await fetchJson('/api/assembly');
    setAssembly(snapshot);
    setError('');
  }, []);

  return (
    <AtelierShell
      workspace="工作空间"
      navigation={<RuntimeNavigation active="home" />}
      activePage="home"
    >
      <PageHeading
        title="系统工作台"
        description="查看微内核装配状态，并管理各进程域。"
        actions={<a className="btn ghost small" href="/logs">运行日志 <Icon name="arrow" size={15} /></a>}
      />
      <DomainAssemblyPanel
        onDomainAction={operateDomain}
        snapshot={assembly}
        error={error}
        loading={loading}
        refreshInterval={5000}
      />
    </AtelierShell>
  );
}
