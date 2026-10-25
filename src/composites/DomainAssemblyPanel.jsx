import React, { useEffect, useState } from 'react';
import { Badge, Panel, Icon, Drawer, DetailList } from '../ui';
import { domainOperation } from '../domain-control.mjs';

function domainControlActions(domain) {
  if (domain.process?.is_stopped || domain.status === 'stopped') return ['start'];
  if (domain.status === 'spawning') return [];
  if (domain.status === 'active') return domain.ready === null ? ['update'] : ['stop', 'restart', 'update'];
  return ['restart'];
}

/** 完整域装配面板。snapshot 为 /api/assembly 数据；刷新和接口调用由页面负责。 */
export function DomainAssemblyPanel({
  snapshot = null,
  error = '',
  loading = false,
  title = '域装配',
  source = 'kernel.runtime',
  refreshInterval = 5000,
  onDomainSelect,
  onDomainAction,
}) {
  const [selectedId, setSelectedId] = useState(null);
  const [openControlId, setOpenControlId] = useState(null);
  const [busy, setBusy] = useState({});
  const [actionError, setActionError] = useState('');
  useEffect(() => {
    const closeMenus = event => {
      if (!event.target.closest?.('.assembly-status-control')) setOpenControlId(null);
    };
    document.addEventListener('pointerdown', closeMenus);
    return () => document.removeEventListener('pointerdown', closeMenus);
  }, []);
  const operate = async (domain, action) => {
    if (busy[domain.domain_id]) return;
    setOpenControlId(null);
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
  const domains = (snapshot?.domains || []).filter(domain => domain.is_process);
  const ready = domains.filter(domain => domain.status === 'active' && domain.ready === true).length;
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
        <Badge tone={domains.length && ready === domains.length ? 'success' : 'warning'}>
          {snapshot ? `${ready} / ${domains.length} 进程域就绪` : error ? '读取失败' : '正在读取内核状态'}
        </Badge>
      </div>
      {error && <p role="alert" className="error-text">{error}{snapshot ? '（保留上次快照）' : ''}</p>}
      {actionError && <p role="alert" className="error-text">{actionError}</p>}
      <div className="assembly-grid" aria-label="进程域装配状态" aria-busy={loading}>
        {domains.map(domain => {
          const operation = domainOperation(domain);
          const pending = busy[domain.domain_id];
          const blocked = domain.domain_id === 'web';
          const isReady = domain.status === 'active' && domain.ready === true;
          const actions = blocked ? [] : domainControlActions(domain);
          const actionLabels = { start: '启动', stop: '关闭', restart: '重启', update: '更新' };
          return <article key={domain.domain_id} className="domain-status">
            <div className="row assembly-card-top">
              <span className={`tiny-dot ${isReady ? '' : 'off'}`} />
              <b>{domain.domain_id}</b>
              <div className="assembly-status-control">
                <button
                  type="button"
                  className="assembly-status-button"
                  disabled={!onDomainAction || !!pending || !actions.length}
                  title={blocked ? 'Web 域承载当前控制页面，不能从此页面控制自身' : actions.length === 1 ? `${actionLabels[actions[0]]} ${domain.domain_id} 域` : actions.length ? `选择 ${domain.domain_id} 域操作` : `${domain.domain_id} 域正在启动`}
                  aria-haspopup={actions.length > 1 ? 'menu' : undefined}
                  aria-expanded={actions.length > 1 ? openControlId === domain.domain_id : undefined}
                  onClick={() => actions.length === 1
                    ? operate(domain, actions[0])
                    : setOpenControlId(current => current === domain.domain_id ? null : domain.domain_id)}
                >
                  <Badge tone={isReady ? 'success' : 'warning'}>
                    {pending ? ({ stop: '关闭中…', start: '启动中…', restart: '重启中…', update: '更新中…' }[pending]) : operation.label}
                  </Badge>
                </button>
                {actions.length > 1 && openControlId === domain.domain_id && <div className="assembly-control-options" role="menu" aria-label={`${domain.domain_id} 域控制操作`}>
                  {actions.map(action => <button
                    key={action}
                    type="button"
                    role="menuitem"
                    className="assembly-control-option"
                    disabled={!!pending}
                    onClick={() => operate(domain, action)}
                  >{actionLabels[action]}</button>)}
                </div>}
              </div>
            </div>
            <small>{domain.runtime}</small>
            <button
              type="button"
              className="assembly-details"
              onClick={() => select(domain)}
              aria-label={`查看 ${domain.domain_id} 域装配详情`}
            >
              {(domain.routes || []).length} 个路由 · 查看详情 <Icon name="arrow" size={12} />
            </button>
          </article>;
        })}
      </div>
      {snapshot && !domains.length && <p className="muted">当前快照没有进程域。</p>}
      <div className="assembly-foot">
        <span>路由注册状态与业务 ping 分开检查；日志存在不等于模型结果正确。</span>
        {snapshot && Number.isFinite(snapshot.total_events) && Number.isFinite(snapshot.invalid_count) && <code>
          {snapshot.event_scope === 'web_subscription' ? '本次 Web 订阅 · ' : ''}
          {snapshot.total_events} 个消息观察事件 · {snapshot.invalid_count} 次无效目标
        </code>}
      </div>
    </Panel>
    <Drawer open={!!selected} onClose={() => setSelectedId(null)} title="域装配详情">
      {selected && <>
        <DetailList items={[
          ['域名', selected.domain_id],
          ['内核状态', selected.status],
          ['业务就绪', String(selected.ready)],
          ['运行方式', selected.runtime],
        ]} />
        <h3 className="assembly-detail-title">已注册路由</h3>
        <pre className="assembly-detail-json">{(selected.routes || []).join('\n')}</pre>
        <pre className="assembly-detail-json">{JSON.stringify(selected.details || { error: selected.error }, null, 2)}</pre>
      </>}
    </Drawer>
  </>;
}
