/** 应用入口：启动 IndexedDB/词库 → hash 路由 → 六个页面挂载/卸载 */
import './styles.css';
import { h } from './ui/dom';
import { store } from './ui/store';
import { ROUTES, parseHash, type RouteName } from './ui/router';
import { mountLibrary } from './ui/pages/LibraryPage';
import { mountRecord } from './ui/pages/RecordPage';
import { mountSentence } from './ui/pages/SentencePage';
import { mountExpression } from './ui/pages/ExpressionPage';
import { mountPreview } from './ui/pages/PreviewPage';
import { mountExport } from './ui/pages/ExportPage';

const MOUNTERS: Record<RouteName, (host: HTMLElement) => () => void> = {
  library: mountLibrary,
  record: mountRecord,
  sentence: mountSentence,
  expression: mountExpression,
  preview: mountPreview,
  export: mountExport,
};

const app = document.getElementById('app')!;

const nav = h('nav', { class: 'nav' },
  ...ROUTES.map((r) => h('a', { href: `#/${r.name}`, 'data-route': r.name },
    h('span', { class: 'n-ico' }, r.icon), r.label)),
);

const wordPill = h('span', { class: 'pill' }, h('span', { class: 'dot' }), '词库加载中…');
const topbar = h('header', { class: 'topbar' },
  h('div', { class: 'brand' },
    h('div', { class: 'brand-logo' }, '手语'),
    h('div', {}, h('h1', {}, '手语工坊'), h('small', {}, 'SIGN STUDIO · 合成与播报编辑')),
  ),
  nav,
  h('div', { class: 'topbar-meta' }, wordPill),
);

const pageHost = h('main', {
  id: 'page-host',
  style: 'flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden;position:relative',
});

app.append(topbar, pageHost);

let cleanup: (() => void) | null = null;
let currentRoute: RouteName | null = null;

function renderRoute() {
  const { route } = parseHash();
  if (cleanup) {
    try { cleanup(); } catch (e) { console.error('cleanup error', e); }
    cleanup = null;
  }
  pageHost.innerHTML = '';
  currentRoute = route;
  nav.querySelectorAll('a').forEach((a) => {
    a.classList.toggle('active', (a as HTMLElement).dataset.route === route);
  });
  try {
    cleanup = MOUNTERS[route](pageHost) ?? null;
  } catch (e) {
    console.error('页面挂载失败', e);
    pageHost.append(h('div', { class: 'card empty-hint', style: 'margin:24px' },
      `页面挂载失败：${(e as Error).message}`,
      h('div', { style: 'margin-top:12px' }, h('button', { class: 'btn btn-primary', onClick: () => location.reload() }, '重新加载'))));
  }
}

async function boot() {
  pageHost.append(h('div', { class: 'loading-mask' }, h('div', { style: 'display:flex;align-items:center' },
    h('div', { class: 'spinner' }), '正在初始化 IndexedDB 词库与数字人…')));
  try {
    await store.init();
    // 调试/自动化验证钩子（不影响正常使用）
    (window as unknown as { __signStudio?: unknown }).__signStudio = { store };
    wordPill.innerHTML = '';
    wordPill.append(h('span', { class: 'dot' }), `IndexedDB · ${store.words.length} 词就绪`);
    window.addEventListener('hashchange', renderRoute);
    renderRoute();
  } catch (e) {
    console.error(e);
    pageHost.innerHTML = '';
    pageHost.append(h('div', { class: 'card empty-hint', style: 'margin:24px' },
      `初始化失败：${(e as Error).message}（请使用现代浏览器并允许 IndexedDB）`));
  }
}

void boot();
