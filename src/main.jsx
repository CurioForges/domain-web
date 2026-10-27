import React, { Suspense, lazy, startTransition, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { internalPageUrl } from './navigation.mjs';
import { PAGE_PATHS, resolvePageRoute } from './route-manifest.mjs';
import HomePage from './pages/home/HomePage';
import { AtelierShell, RuntimeNavigation } from './shell/AtelierShell';
import './styles/index.css';
import './styles/application.css';

const pages = {
  home: HomePage,
  maintenance: lazy(() => import('./pages/home/MaintenancePage')),
  logs: lazy(() => import('./pages/home/LogsPage')),
  settings: lazy(() => import('./pages/home/SettingsPage')),
  jobs: lazy(() => import('./pages/home/JobsPage')),
  publishers: lazy(() => import('./pages/home/PublishersPage')),
  monitor: lazy(() => import('./pages/home/MonitorPage')),
  terms: lazy(() => import('./pages/home/TermsPage')),
  components: lazy(() => import('./pages/development/WorkshopPage')),
  assets: lazy(() => import('./pages/development/AssetLibraryPage')),
  devLogs: lazy(() => import('./pages/development/LogsPage')),
  handlers: lazy(() => import('./pages/development/HandlersPage')),
  pipeline: lazy(() => import('./pages/development/PipelinePage')),
};

function PageLoading({ active }) {
  return (
    <AtelierShell
      workspace="工作空间"
      navigation={<RuntimeNavigation active={active} />}
      header={<div className="topbar"><strong>正在打开页面</strong></div>}
    >
      <main className="route-message route-message--loading" role="status" aria-live="polite">
        正在加载页面…
      </main>
    </AtelierShell>
  );
}

function NotFoundPage() {
  return (
    <main className="route-message" role="status">
      <h1>页面不存在</h1>
      <p>这个地址没有对应的前端页面。</p>
      <a className="btn" href="/">返回系统总览</a>
    </main>
  );
}

class PageErrorBoundary extends React.Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="route-message" role="alert">
        <h1>页面加载失败</h1>
        <p>页面模块或渲染过程发生错误。可以重新加载此页，或返回系统总览。</p>
        <pre>{this.state.error.message || String(this.state.error)}</pre>
        <div className="route-message-actions">
          <button className="btn" type="button" onClick={() => window.location.reload()}>重新加载</button>
          <a className="btn ghost" href="/">返回系统总览</a>
        </div>
      </main>
    );
  }
}

function currentPath() {
  return window.location.pathname;
}

function Application() {
  const [pathname, setPathname] = useState(currentPath);
  const route = resolvePageRoute(pathname);
  const Page = route ? pages[route.page] : NotFoundPage;

  useEffect(() => {
    const updatePath = () => startTransition(() => setPathname(currentPath()));
    const navigate = event => {
      const anchor = event.target.closest?.('a[href]');
      const next = internalPageUrl(event, anchor, window.location.href, PAGE_PATHS);
      if (!next) return;
      event.preventDefault();
      if (next.href === window.location.href) return;
      window.history.pushState(null, '', next.href);
      updatePath();
    };

    window.addEventListener('popstate', updatePath);
    document.addEventListener('click', navigate);
    return () => {
      window.removeEventListener('popstate', updatePath);
      document.removeEventListener('click', navigate);
    };
  }, []);

  useEffect(() => {
    document.title = `Atelier — ${route?.title || '页面不存在'}`;
    window.scrollTo(0, 0);
  }, [pathname, route?.title]);

  return (
    <PageErrorBoundary key={pathname}>
      <Suspense fallback={<PageLoading active={route?.page} />}>
        <Page />
      </Suspense>
    </PageErrorBoundary>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('前端入口缺少 #root 挂载节点');
createRoot(rootElement).render(<Application />);
