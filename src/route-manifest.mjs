/** Browser page routes shared by the client router and the web server SPA fallback. */
export const PAGE_ROUTES = Object.freeze([
  { path: '/', title: '首页', page: 'home' },
  { path: '/logs', title: '运行日志', page: 'logs' },
  { path: '/settings', title: '系统设置', page: 'settings' },
  { path: '/jobs', title: '任务管理', page: 'jobs' },
  { path: '/publishers', title: '发布管理', page: 'publishers' },
  { path: '/monitor', title: '频道监控', page: 'monitor' },
  { path: '/dev/components', title: '组件工坊', page: 'components' },
  { path: '/dev/assets', title: '设计资产库', page: 'assets' },
  { path: '/dev/logs', title: '开发日志', page: 'devLogs' },
  { path: '/handlers', title: '处理器注册表', page: 'handlers' },
  { path: '/dev/pipeline', title: '管线实验', page: 'pipeline' },
].map(route => Object.freeze(route)));

const routeByPath = new Map(PAGE_ROUTES.map(route => [route.path, route]));

export function normalizePagePath(pathname) {
  return String(pathname || '/').replace(/\/+$/, '') || '/';
}

export function resolvePageRoute(pathname) {
  return routeByPath.get(normalizePagePath(pathname)) || null;
}

export function isPageRoute(pathname) {
  return resolvePageRoute(pathname) !== null;
}

export const PAGE_PATHS = new Set(PAGE_ROUTES.map(route => route.path));
