/** 极简 hash 路由：#/library | #/record?word=w001 | ... */
export type RouteName = 'library' | 'record' | 'sentence' | 'expression' | 'preview' | 'export';

export const ROUTES: Array<{ name: RouteName; label: string; icon: string }> = [
  { name: 'library', label: '词库', icon: '📚' },
  { name: 'record', label: '动作录入', icon: '🦴' },
  { name: 'sentence', label: '句子编排', icon: '🧩' },
  { name: 'expression', label: '表情口型', icon: '😊' },
  { name: 'preview', label: '播报预览', icon: '🎬' },
  { name: 'export', label: '导出帧序列', icon: '📦' },
];

const NAMES: RouteName[] = ROUTES.map((r) => r.name);

export function parseHash(): { route: RouteName; params: URLSearchParams } {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query] = raw.split('?');
  const route = (NAMES.includes(path as RouteName) ? path : 'library') as RouteName;
  return { route, params: new URLSearchParams(query ?? '') };
}

export function navigate(path: string) {
  if (location.hash === `#/${path}`) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    location.hash = `#/${path}`;
  }
}
