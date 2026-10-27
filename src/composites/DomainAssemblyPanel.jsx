import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { Badge, Panel, Icon, Drawer, DetailList, Button, DropdownMenu } from '../ui';
import { domainOperation } from '../domain-control.mjs';
import { getRuntimeAvailability, subscribeRuntimeAvailability } from '../runtime-domains.mjs';

function domainControlActions(domain) {
  if (domain.process?.is_stopped || domain.status === 'stopped') return ['start'];
  if (domain.status === 'spawning') return [];
  // Web hosts this control surface: allow a live refresh and recovery start,
  // but never expose stop/restart (both would take the UI offline).
  if (String(domain.domain_id).toLowerCase() === 'web') {
    return domain.status === 'active' ? ['update'] : ['start'];
  }
  if (domain.status === 'active') return ['stop', 'restart', 'update'];
  return ['restart'];
}

/** 完整域装配面板。snapshot 为 /api/assembly 数据；刷新和接口调用由页面负责。 */
export function DomainAssemblyPanel({
  snapshot = null,
  error = '',
  loading = false,
  title = '域装配',
  source = 'kernel.runtime',
  refreshInterval = 0,
  onDomainSelect,
  onDomainAction,
}) {
  const [selectedId, setSelectedId] = useState(null);
  const [busy, setBusy] = useState({});
  const [actionError, setActionError] = useState('');
  const runtimeAvailability = useSyncExternalStore(
    subscribeRuntimeAvailability,
    getRuntimeAvailability,
    getRuntimeAvailability,
  );
  const currentSnapshot = useMemo(() => {
    if (!runtimeAvailability.initialized) return snapshot;
    const domains = new Map((snapshot?.domains || []).map(domain => [domain.domain_id, domain]));
    for (const state of runtimeAvailability.domains) {
      const previous = domains.get(state.domain_id);
      const sameInstance = previous && (previous.instance_id == null || previous.instance_id === state.instance_id);
      const sameStatus = previous?.status === String(state.status).toLowerCase();
      domains.set(state.domain_id, {
        ...previous,
        ...state,
        status: String(state.status).toLowerCase(),
        is_process: previous?.is_process ?? true,
        runtime: previous?.runtime || '由内核状态观察流更新',
        routes: previous?.routes || [],
        ready: sameInstance && sameStatus ? previous?.ready ?? null : null,
      });
    }
    return { ...snapshot, domains: [...domains.values()] };
  }, [snapshot, runtimeAvailability]);
  const operate = async (domain, action) => {
    if (busy[domain.domain_id]) return;
    setBusy(old => ({ ...old, [domain.domain_id]: action }));
    setActionError('');
    try {
      await onDomainAction(domain.domain_id, action);
    } catch (reason) {
      setActionError(`${domain.domain_id} 操作失败：${reason.message}`);
    } finally {
      setBusy(old => ({ ...old, [domain.domain_id]: null }));
    }
  };
  const domains = (currentSnapshot?.domains || []).filter(domain => domain.is_process);
  const online = domains.filter(domain => domain.status === 'active').length;
  const selected = domains.find(domain => domain.domain_id === selectedId);
  const select = domain => {
    setSelectedId(domain.domain_id);
    onDomainSelect?.(domain);
  };

  return <>
    <Panel className="assembly-panel">
      <div className="assembly-heading">
        <div>
          <h2>{title}</h2>
          <span>来源：{source}{refreshInterval > 0 && ` · 每 ${refreshInterval / 1000} 秒刷新`}</span>
        </div>
        <Badge tone={domains.length && online === domains.length ? 'success' : 'warning'}>
          {currentSnapshot ? `${online} / ${domains.length} 个进程域在线` : error ? '读取失败' : '正在读取内核状态'}
        </Badge>
      </div>
      {error && <p role="alert" className="error-text">{error}{snapshot ? '（保留上次快照）' : ''}</p>}
      {actionError && <p role="alert" className="error-text">{actionError}</p>}
      <div className="assembly-grid" aria-label="进程域装配状态" aria-busy={loading}>
        {domains.map(domain => {
          const operation = domainOperation(domain);
          const pending = busy[domain.domain_id];
          const isOnline = domain.status === 'active';
          const actions = domainControlActions(domain);
          const statusLabel = operation.label;
          const actionLabels = { start: '启动', stop: '关闭', restart: '重启', update: '更新' };
          return <article key={domain.domain_id} className="domain-status">
            <div className="row assembly-card-top">
              <span className={`tiny-dot ${isOnline ? '' : 'off'}`} />
              <b>{domain.domain_id}</b>
              <div className="assembly-status-control">
                <DropdownMenu
                  className="assembly-status-button"
                  disabled={!onDomainAction || !!pending || !actions.length}
                  title={actions.length === 1 ? `${actionLabels[actions[0]]} ${domain.domain_id} 域` : actions.length ? `选择 ${domain.domain_id} 域操作` : `${domain.domain_id} 域正在启动`}
                  label={`${domain.domain_id} 域控制操作`}
                  items={actions.map(action => ({value:action,label:actionLabels[action]}))}
                  onAction={action => operate(domain, action)}
                >
                  <Badge tone={isOnline ? 'success' : 'warning'}>
                    {pending ? ({ stop: '关闭中…', start: '启动中…', restart: '重启中…', update: '更新中…' }[pending]) : statusLabel}
                  </Badge>
                </DropdownMenu>
              </div>
            </div>
            <small>{domain.runtime}</small>
            <Button
              variant="plain"
              className="assembly-details"
              onClick={() => select(domain)}
              aria-label={`查看 ${domain.domain_id} 域装配详情`}
            >
              {(domain.routes || []).length} 个路由 · 查看详情 <Icon name="arrow" size={12} />
            </Button>
          </article>;
        })}
      </div>
      {currentSnapshot && !domains.length && <p className="muted">当前快照没有进程域。</p>}
      <div className="assembly-foot">
        <span>在线状态来自内核观察流；页面不向各域发送 Ping 探测。</span>
        {currentSnapshot && Number.isFinite(currentSnapshot.total_events) && Number.isFinite(currentSnapshot.invalid_count) && <code>
          {currentSnapshot.event_scope === 'web_subscription' ? '本次 Web 订阅 · ' : ''}
          {currentSnapshot.total_events} 个消息观察事件 · {currentSnapshot.invalid_count} 次无效目标
        </code>}
      </div>
    </Panel>
    <Drawer open={!!selected} onClose={() => setSelectedId(null)} title="域装配详情">
      {selected && <>
        <DetailList items={[
          ['域名', selected.domain_id],
          ['内核状态', selected.status],
          ['业务就绪探测', selected.ready === null ? '未探测（在线状态由内核观察流提供）' : String(selected.ready)],
          ['运行方式', selected.runtime],
        ]} />
        <h3 className="assembly-detail-title">已注册路由</h3>
        <pre className="assembly-detail-json">{(selected.routes || []).join('\n')}</pre>
        <pre className="assembly-detail-json">{JSON.stringify(selected.details || { error: selected.error }, null, 2)}</pre>
      </>}
    </Drawer>
  </>;
}
