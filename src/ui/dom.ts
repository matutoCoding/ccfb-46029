/** 轻量 hyperscript DOM 构建工具与通用控件 */

export type Child = Node | string | number | null | undefined | false;

type Props = Record<string, unknown> & {
  class?: string;
  className?: string;
  style?: string | Record<string, string | number>;
  onClick?: (e: MouseEvent) => void;
  onInput?: (e: Event) => void;
  onChange?: (e: Event) => void;
  onPointerDown?: (e: PointerEvent) => void;
  onDblClick?: (e: MouseEvent) => void;
  ref?: (el: HTMLElement) => void;
};

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, val] of Object.entries(props)) {
      if (val === null || val === undefined || val === false) continue;
      if (key === 'class' || key === 'className') {
        el.className = String(val);
      } else if (key === 'style') {
        if (typeof val === 'string') el.setAttribute('style', val);
        else Object.assign(el.style, val as Record<string, string>);
      } else if (key.startsWith('on') && typeof val === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), val as EventListener);
      } else if (key === 'ref' && typeof val === 'function') {
        (val as (e: HTMLElement) => void)(el);
      } else if (key in el && key !== 'list') {
        try {
          (el as unknown as Record<string, unknown>)[key] = val;
        } catch {
          el.setAttribute(key, String(val));
        }
      } else {
        el.setAttribute(key, String(val));
      }
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function clear(el: HTMLElement) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

let toastContainer: HTMLDivElement | null = null;
export function toast(message: string, kind: 'info' | 'ok' | 'error' = 'info', ms = 2600) {
  if (!toastContainer) {
    toastContainer = h('div', { class: 'toast-container' });
    document.body.append(toastContainer);
  }
  const t = h('div', { class: `toast toast-${kind}` }, message);
  toastContainer.append(t);
  setTimeout(() => {
    t.classList.add('toast-out');
    setTimeout(() => t.remove(), 320);
  }, ms);
}

export function sliderRow(
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  onInput: (v: number) => void,
  format?: (v: number) => string,
): HTMLElement {
  const valLabel = h('span', { class: 'slider-val' }, format ? format(value) : value.toFixed(2));
  const input = h('input', {
    type: 'range', min: String(min), max: String(max), step: String(step), value: String(value),
    class: 'slider',
    onInput: (e: Event) => {
      const v = Number((e.target as HTMLInputElement).value);
      valLabel.textContent = format ? format(v) : v.toFixed(2);
      onInput(v);
    },
  }) as HTMLInputElement;
  return h('label', { class: 'slider-row' },
    h('span', { class: 'slider-label' }, label),
    input,
    valLabel,
  );
}

export function selectRow<T extends string>(
  label: string,
  options: Array<{ value: T; label: string }>,
  value: T,
  onChange: (v: T) => void,
): HTMLElement {
  const sel = h('select', {
    class: 'select',
    onChange: (e: Event) => onChange((e.target as HTMLSelectElement).value as T),
  }, ...options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label))) as HTMLSelectElement;
  return h('label', { class: 'select-row' }, h('span', { class: 'slider-label' }, label), sel);
}

export function button(
  label: string,
  onClick: () => void,
  variant: 'primary' | 'ghost' | 'danger' | 'ok' = 'ghost',
  extraClass = '',
): HTMLButtonElement {
  return h('button', {
    class: `btn btn-${variant} ${extraClass}`,
    onClick: (e: MouseEvent) => { e.preventDefault(); onClick(); },
  }, label) as HTMLButtonElement;
}

/** 简单模态框，返回关闭函数 */
export function modal(title: string, content: HTMLElement, actions: Array<{ label: string; variant?: string; onClick: (close: () => void) => void }> = []): () => void {
  const overlay = h('div', { class: 'modal-overlay' });
  const close = () => overlay.remove();
  const card = h('div', { class: 'modal-card', onClick: (e: MouseEvent) => e.stopPropagation() },
    h('div', { class: 'modal-head' }, h('h3', {}, title), h('button', { class: 'modal-x', onClick: () => close() }, '×')),
    h('div', { class: 'modal-body' }, content),
    h('div', { class: 'modal-foot' },
      ...actions.map((a) => button(a.label, () => a.onClick(close), (a.variant as 'primary' | 'ghost' | 'danger' | 'ok') ?? 'ghost')),
    ),
  );
  overlay.append(card);
  overlay.addEventListener('click', close);
  document.body.append(overlay);
  return close;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function formatTime(sec: number): string {
  if (!isFinite(sec)) return '0.0s';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return m > 0 ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)}s`;
}
