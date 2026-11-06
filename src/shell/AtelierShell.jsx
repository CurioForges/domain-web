import React, {useEffect,useState,useSyncExternalStore} from 'react';
import {AppShell,Badge,Button,Icon} from '../ui';
import {
  getRuntimeAvailability,
  subscribeRuntimeAvailability,
  acceptRuntimeSnapshot,
  refreshRuntimeAvailability,
  isDomainAvailable,
} from '../runtime-domains.mjs';

const PAGE_LABELS = {
  home: '系统总览',
  maintenance: '开发维护',
  logs: '运行日志',
  settings: '系统设置',
  jobs: '任务管理',
  publishers: '发布管理',
  monitor: '频道监控',
  terms: '名词对照',
};

export function AtelierBrand(){
  return <a className="brand" href="/" aria-label="Atelier 系统总览"><span className="brand-mark">a<span>·</span></span><div>atelier<small>CREATIVE SYSTEM</small></div></a>;
}
export function WebConnectionStatus({connected}){
  return <div className="sidebar-foot" role="status" aria-live="polite"><span className={`tiny-dot ${connected?'':'off'}`}/>{connected?'Web 域已连接':'Web 域连接中'}<span>NODE</span></div>;
}
export function AtelierSidebar({children,workspace='组件工坊',onCatalog,connected}){
  return <><AtelierBrand/><div className="workspace-label"><span className="tiny-dot"/>{workspace}<span>v0.1</span></div>{children}<div className="sidebar-bottom"><div className="sidebar-note"><Icon name="layers"/><strong>一套语言，多种创作。</strong><p>为视频本地化与漫剧工作流<br/>构建的共享组件系统。</p>{onCatalog&&<Button size="small" onClick={onCatalog}>查看组件索引 <Icon name="arrow" size={14}/></Button>}</div><WebConnectionStatus connected={connected}/></div></>;
}
function WorkspaceTopbar({page,theme,onToggleTheme,connected}){
  const title = PAGE_LABELS[page] || page || '工作空间';
  return <div className="topbar">
    <div className="breadcrumb"><span>工作空间</span><Icon name="chevron" size={13}/><strong>{title}</strong></div>
    <div className="top-actions">
      <Badge tone={connected?'success':'warning'}>{connected?'Web 域已连接':'Web 域连接中'}</Badge>
      <Button size="icon" aria-label={theme==='light'?'切换深色主题':'切换浅色主题'} onClick={onToggleTheme}><Icon name={theme==='light'?'moon':'sun'} /></Button>
      <span className="avatar">A</span>
    </div>
  </div>;
}
/** 产品页面共用外壳与顶栏；正式页面通过 activePage 只提供当前导航位置。 */
export function AtelierShell({navigation,workspace,onCatalog,header,activePage,children}){
  const [connected,setConnected] = useState(false);
  const [theme,setTheme] = useState(() => {
    if (typeof window === 'undefined') return 'light';
    try { return window.localStorage.getItem('atelier-theme') || 'light'; }
    catch { return 'light'; }
  });
  useEffect(()=>{
    void refreshRuntimeAvailability();
    const events = new EventSource('/api/events?topics=runtime');
    events.onopen = () => setConnected(true);
    events.onerror = () => setConnected(false);
    const onRuntime = event => {
      try {
        acceptRuntimeSnapshot(JSON.parse(event.data));
        void refreshRuntimeAvailability();
      }
      catch { /* A malformed state frame must not break the shell or its reconnecting stream. */ }
    };
    events.addEventListener('runtime', onRuntime);
    return () => { events.removeEventListener('runtime', onRuntime); events.close(); };
  },[]);
  useEffect(()=>{
    document.documentElement.dataset.theme = theme;
    try { window.localStorage.setItem('atelier-theme',theme); }
    catch { /* Theme remains active for this page when storage is unavailable. */ }
  },[theme]);
  const toggleTheme = () => setTheme(value => value === 'light' ? 'dark' : 'light');
  const pageHeader = activePage
    ? <WorkspaceTopbar page={activePage} theme={theme} onToggleTheme={toggleTheme} connected={connected}/>
    : header;
  return <AppShell sidebar={<AtelierSidebar workspace={workspace} onCatalog={onCatalog} connected={connected}>{navigation}</AtelierSidebar>} header={pageHeader}>{children}</AppShell>;
}
export function RuntimeNavigation({active}){
  const runtimeAvailability = useSyncExternalStore(
    subscribeRuntimeAvailability,
    getRuntimeAvailability,
    getRuntimeAvailability,
  );
  const schedulerAvailable = isDomainAvailable('scheduler');
  const monitorAvailable = isDomainAvailable('daemons');
  const publishersAvailable = isDomainAvailable('publishers');
  const pipelinesAvailable = isDomainAvailable('pipelines');
  const items = [
    ['home', '/', 'grid', '系统总览'],
    ...(schedulerAvailable?[['jobs', '/jobs', 'layers', '任务管理']]:[]),
    ...(pipelinesAvailable?[['terms', '/terms', 'book', '名词对照']]:[]),
    ...(publishersAvailable?[['publishers', '/publishers', 'upload', '发布管理']]:[]),
    ...(monitorAvailable?[['monitor','/monitor','search','频道监控']]:[]),
    ['logs', '/logs', 'book', '运行日志'],
    ['settings', '/settings', 'sliders', '系统设置'],
    ['maintenance', '/maintenance', 'code', '开发维护'],
  ];
  return <nav className="side-nav" aria-label="运行导航">{items.map(([id,href,icon,label])=><a key={id} href={href} className={active===id?'active':''} aria-current={active===id?'page':undefined}><Icon name={icon}/><span>{label}</span></a>)}</nav>;
}
