// 가벼운 DOM 헬퍼 (프레임워크 없음)
type Child = Node | string | number | null | undefined | false | Child[];
type Props = Record<string, any> | null;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props, ...children: Child[]): HTMLElementTagNameMap[K];
export function h(tag: string, props?: Props, ...children: Child[]): HTMLElement;
export function h(tag: string, props: Props = null, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k in el && typeof v !== 'string') (el as any)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
}

export function svg(markup: string): HTMLElement {
  const d = document.createElement('div');
  d.className = 'svgwrap';
  d.innerHTML = markup;
  return d;
}

/** HTML 문자열의 첫 요소 */
export function html(markup: string): HTMLElement {
  const d = document.createElement('div');
  d.innerHTML = markup.trim();
  return (d.firstElementChild as HTMLElement) ?? d;
}

export function toast(msg: string, kind: 'info' | 'ok' | 'warn' | 'err' = 'info', ms = 2600) {
  let host = document.getElementById('toasts');
  if (!host) {
    host = h('div', { id: 'toasts' });
    document.body.appendChild(host);
  }
  const t = h('div', { class: `toast ${kind}` }, msg);
  host.appendChild(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}

/** 앱 내 확인 대화상자 (브라우저 confirm 대신) */
export function ask(title: string, body: string | Node, buttons: { label: string; value: string; kind?: string }[]): Promise<string | null> {
  return new Promise((resolve) => {
    const close = (v: string | null) => { back.remove(); resolve(v); };
    const back = h('div', { class: 'modal-back', onclick: (e: Event) => { if (e.target === back) close(null); } },
      h('div', { class: 'modal' },
        h('h3', null, title),
        typeof body === 'string' ? h('p', null, body) : body,
        h('div', { class: 'modal-btns' },
          buttons.map((b) => h('button', { class: `btn ${b.kind ?? ''}`, onclick: () => close(b.value) }, b.label)))));
    document.body.appendChild(back);
  });
}

// ── 피드백 ──
let audio: AudioContext | null = null;
export function beep(kind: 'ok' | 'warn' | 'tick' = 'ok', enabled = true) {
  if (!enabled) return;
  try {
    audio ??= new (window.AudioContext || (window as any).webkitAudioContext)();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = kind === 'ok' ? 1046 : kind === 'warn' ? 330 : 1500;
    g.gain.value = 0.25;
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + (kind === 'tick' ? 0.04 : kind === 'ok' ? 0.18 : 0.4));
  } catch { /* noop */ }
}
export function vibrate(pattern: number | number[]) {
  try { navigator.vibrate?.(pattern); } catch { /* noop */ }
}

let wakeLock: any = null;
export async function keepAwake(on: boolean): Promise<boolean> {
  try {
    if (on) {
      if (!('wakeLock' in navigator)) return false;
      if (wakeLock && !wakeLock.released) return true;
      wakeLock = await (navigator as any).wakeLock.request('screen');
      return true;
    }
    await wakeLock?.release();
    wakeLock = null;
    return true;
  } catch {
    return false;
  }
}

export const fmt = (x: number | undefined | null, d = 1) =>
  x === undefined || x === null || !isFinite(x) ? '—' : (Math.abs(x) < 0.5 * 10 ** -d ? 0 : x).toFixed(d);

export function field(label: string, input: HTMLElement, hint?: string): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'flabel' }, label), input, hint ? h('small', { class: 'hint' }, hint) : null);
}

export function numInput(value: number | undefined, opts: { step?: number; min?: number; max?: number; placeholder?: string; required?: boolean } = {}): HTMLInputElement {
  return h('input', {
    type: 'number', inputmode: 'decimal', value: value ?? '', step: opts.step ?? 'any', min: opts.min, max: opts.max,
    placeholder: opts.placeholder, required: opts.required,
  }) as HTMLInputElement;
}

export const numVal = (el: HTMLInputElement): number | undefined => (el.value.trim() === '' ? undefined : Number(el.value));

// ── 화면 켜짐 유지 정책 (§19) ──
// 화면이 꺼지면 자이로 방향 추적이 끊겨 기준을 다시 재야 한다. 측정을 시작한 뒤로는 화면을 켜 두고,
// 다른 앱에 다녀오면 다시 켠다. 30분 동안 아무 조작이 없으면 놓아 준다 (배터리).
let awakeWanted = false;
let lastActivity = Date.now();
let awakePolicyOn = false;
const IDLE_MS = 30 * 60 * 1000;
export function stayAwake() {
  awakeWanted = true;
  lastActivity = Date.now();
  void keepAwake(true);
  if (awakePolicyOn) return;
  awakePolicyOn = true;
  const touch = () => { lastActivity = Date.now(); if (awakeWanted) void keepAwake(true); };
  document.addEventListener('pointerdown', touch, true);
  window.addEventListener('hashchange', touch);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && awakeWanted) void keepAwake(true); });
  setInterval(() => { if (awakeWanted && Date.now() - lastActivity > IDLE_MS) void keepAwake(false); }, 60 * 1000);
}
/** 측정·이동 같은 활동 알림 (터치가 없어도 유휴로 보지 않게) */
export function markActivity() { lastActivity = Date.now(); }
