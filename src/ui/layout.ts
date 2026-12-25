import { h, toast, svg } from './dom';
import { sensors } from '../sensor/hub';
import { IS_BETA } from '../db/idb';
import { app, calStatus, ageText } from './state';

const I = (d: string, extra = '') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;
export const ICON = {
  back: I('<path d="M15 5l-7 7 7 7"/>', 'stroke-width="2.4"'),
  home: I('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>'),
  measure: I('<path d="M2 20.5h20"/><rect x="7" y="4" width="10" height="14" rx="2" transform="rotate(-8 12 11)"/><path d="M11 14.6h2" transform="rotate(-8 12 11)"/>'),
  records: I('<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" stroke-width="3"/>'),
  settings: I('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
  ref: I('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>'),
  help: I('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.5V14"/><path d="M12 17.5h.01" stroke-width="3"/>'),
};

function topbar(title: string, back: string | null, right?: Node | null) {
  return h('header', { class: 'topbar' },
    back !== null ? h('a', { class: 'back', href: back, 'aria-label': '뒤로', html: ICON.back }) : h('span', { class: 'back ph' }),
    h('h1', null, title),
    right ?? (sensors.isSim ? h('span', { class: 'sim-badge' }, 'SIM') : IS_BETA ? h('span', { class: 'sim-badge' }, '시험판') : h('span', { class: 'back ph' })));
}

/** 작업 흐름 화면 (뒤로 가기 + 고정 버튼) */
export function screen(title: string, back: string | null, ...children: any[]): HTMLElement {
  return h('div', { class: 'screen' }, topbar(title, back), h('main', { class: 'content' }, ...children));
}

export type Tab = 'home' | 'target' | 'records' | 'settings';
const TABS: [Tab, string, string, string][] = [
  ['home', '#/', '홈', ICON.home],
  ['target', '#/target', '대상 측정', ICON.measure],
  ['records', '#/records', '기록', ICON.records],
  ['settings', '#/settings', '설정', ICON.settings],
];

/** 탭 화면 (홈·대상 측정·기록·설정). top 을 주면 상단에 그대로 붙임 */
export function tabScreen(tab: Tab, title: string, opts: { top?: HTMLElement; bare?: boolean } = {}, ...children: any[]): HTMLElement {
  return h('div', { class: 'screen' },
    topbar(title, null),
    opts.top ?? null,
    h('main', { class: 'content' }, ...children),
    h('nav', { class: 'tabbar', 'aria-label': '주요 메뉴' },
      TABS.map(([k, href, label, icon]) => h('a', { href, class: `${k === tab ? 'on' : ''} ${k === 'target' ? 'tab-measure' : ''}`, 'aria-current': k === tab ? 'page' : null },
        svg(icon).firstElementChild as Element, label))));
}

/** 센서가 아직 시작되지 않았으면 시작 버튼을 보여 주고, 시작되면 onReady 호출 */
export function sensorGate(onReady: () => HTMLElement | void): HTMLElement {
  const host = h('div', { class: 'gate' });
  const show = () => {
    const el = onReady();
    if (el) host.replaceChildren(el);
  };
  if (sensors.running) { queueMicrotask(show); return host; }
  const btn = h('button', { class: 'btn primary big', onclick: async () => {
    btn.disabled = true;
    try {
      await sensors.start();
      const ok = await sensors.waitForSamples(2000);
      if (!ok) throw new Error('센서 값이 들어오지 않습니다. 브라우저의 동작·방향 권한과 HTTPS 접속을 확인하세요.');
      show();
    } catch (e: any) {
      toast(String(e?.message ?? e), 'err', 5000);
      btn.disabled = false;
    }
  } }, '센서 켜기');
  host.append(h('div', { class: 'card center' }, h('b', null, '측정하려면 센서를 켜야 합니다'), h('span', { class: 'hint' }, 'iPhone은 이 버튼을 누르면 동작·방향 접근 허용 창이 뜹니다. 허용을 누르세요.'), btn));
  return host;
}

export function statusChips(): HTMLElement {
  const cs = calStatus();
  const calChip = cs.state === 'ok'
    ? h('span', { class: 'chip ok' }, `보정 ${ageText(Date.now() - app.cal!.createdAt)}`)
    : cs.state === 'expired'
      ? h('a', { class: 'chip warn', href: '#/calibrate' }, '보정 만료, 다시 보정')
      : h('a', { class: 'chip err', href: '#/calibrate' }, '보정 필요');
  return h('div', { class: 'chips' },
    calChip,
    h('span', { class: 'chip' }, app.settings.mountProfile),
    app.settings.inspector ? h('span', { class: 'chip' }, app.settings.inspector) : null);
}

export function badge(text: string, kind: string) {
  return h('span', { class: `badge ${kind}` }, text);
}

/** 문장 속 수치(0.50°, 2.6 mm)를 마킹 노랑으로 강조 */
export function emphasize(text: string): HTMLElement {
  const el = h('span');
  for (const part of text.split(/(\d+(?:\.\d+)?\s?(?:°|mm))/)) {
    if (!part) continue;
    el.append(/^\d/.test(part) ? h('em', null, part) : document.createTextNode(part));
  }
  return el;
}
