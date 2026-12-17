// 주머니 모드: 화면은 켜 둔 채 터치를 막아 이동 중 방향 추적을 이어 간다 (§16, §17)
// 화면에는 잠금 해제 방법만 보인다. 주머니 모드 중에는 자동 캡처도 멈춘다.
import { h, keepAwake, vibrate, toast } from './dom';
import { sensors } from '../sensor/hub';
import type { Measurement } from '../db/types';

const HOLD_MS = 1500;
let overlay: HTMLElement | null = null;
let exitHook: (() => void) | null = null; // 잠금이 풀릴 때 정리 (포커스 차단 해제)

/** 주머니 모드 중인지 (캡처 위젯이 확인) */
export const isPocket = () => !!overlay;

// 곧 주머니 모드로 들어갈 예정 (기준 측정 직후 화면 전환 사이)
let soonUntil = 0;
export const pocketSoon = () => performance.now() < soonUntil;
export function markPocketSoon(ms = 1500) { soonUntil = performance.now() + ms; }

const SVGNS = 'http://www.w3.org/2000/svg';
function ringSvg(): SVGSVGElement {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('viewBox', '0 0 140 140');
  s.setAttribute('class', 'pk-ring');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<circle cx="70" cy="70" r="60" class="pk-track"/><circle cx="70" cy="70" r="60" class="pk-fill" transform="rotate(-90 70 70)"/>
    <g class="pk-finger"><circle cx="70" cy="70" r="15"/><circle cx="70" cy="70" r="25" class="pk-wave"/><circle cx="70" cy="70" r="35" class="pk-wave w2"/></g>`;
  return s;
}

/** 왜 잠겼는지 (화면 안내 문구가 달라짐) */
export type PocketReason = 'ref' | 'pass' | 'manual';
const REASON: Record<PocketReason, { badge?: string; head: string; line: string; title: string }> = {
  // 기준을 재자마자 잠겨서 놀라 바로 푸는 일이 많아, 정상 동작이고 이동한 뒤에 풀라고 먼저 알린다 (v1.9.1)
  ref: {
    badge: '✓ 기준 측정 완료', head: '정상입니다. 이대로 브라켓까지 이동하세요',
    line: '휴대폰 방향을 이어받는 중이라 자동으로 잠갔습니다. 앱을 켠 채 주머니에 넣고 가세요.',
    title: '측정할 브라켓에 도착하면 화면을 길게 누르세요',
  },
  pass: {
    badge: '✓ 합격', head: '다음 브라켓으로 이동하세요',
    line: '앱을 켠 채 들고 가야 방향이 이어집니다.',
    title: '다음 브라켓에 도착하면 화면을 길게 누르세요',
  },
  manual: {
    head: '앱을 켠 채 브라켓으로 이동하세요', line: '휴대폰 방향을 이어받는 중입니다.',
    title: '도착하면 화면을 길게 누르세요',
  },
};

export async function enterPocketMode(reason: PocketReason = 'manual') {
  if (overlay) return;
  if (!sensors.running) {
    try { await sensors.start(); } catch (e: any) { toast(String(e?.message ?? e), 'err', 4000); return; }
  }
  await keepAwake(true);
  const R = REASON[reason];
  const title = h('div', { class: 'pk-title' }, R.title);
  const sub = h('div', { class: 'pk-sub' }, '원이 다 차면 잠금이 풀립니다');
  const ring = ringSvg();
  overlay = h('div', { class: `pocket pk-${reason}`, role: 'dialog', 'aria-label': `주머니 모드: ${R.head}. ${R.title}` },
    h('div', { class: 'pk-lock' }, '🔒 터치 잠김 · 주머니 모드'),
    h('div', { class: 'pk-msg' },
      R.badge ? h('div', { class: 'pk-badge' }, R.badge) : null,
      h('div', { class: 'pk-head' }, R.head),
      h('div', { class: 'pk-line' }, R.line)),
    ring, title, sub);
  let held: any = null;
  let msgT: any = null;
  const reset = (early: boolean) => {
    if (held) { clearTimeout(held); held = null; }
    overlay?.classList.remove('holding');
    if (early) {
      title.textContent = reason === 'manual' ? '조금 더 길게 누르세요' : '아직 이동 중이면 그대로 두세요';
      clearTimeout(msgT);
      msgT = setTimeout(() => { title.textContent = R.title; }, 2200);
    }
  };
  overlay.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    clearTimeout(msgT);
    overlay!.classList.add('holding');
    title.textContent = '그대로 누르고 계세요';
    held = setTimeout(() => { held = null; vibrate(40); exit(); }, HOLD_MS);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) overlay.addEventListener(ev, () => { if (held) reset(true); });
  overlay.addEventListener('contextmenu', (e) => e.preventDefault());
  const exit = () => {
    clearTimeout(msgT);
    overlay?.remove();
    overlay = null;
    exitHook?.();
    exitHook = null;
    document.documentElement.classList.remove('pocket-on');
  };
  // 입력 칸에 포커스가 있으면 자판이 잠금 화면 뒤에 떠 있게 되므로 내리고, 잠긴 동안 포커스를 막는다
  const blurActive = () => { const a = document.activeElement as HTMLElement | null; if (a && a !== document.body && typeof a.blur === 'function') a.blur(); };
  const onFocus = (e: FocusEvent) => { if (overlay && !overlay.contains(e.target as Node)) (e.target as HTMLElement)?.blur?.(); };
  document.addEventListener('focusin', onFocus, true);
  exitHook = () => document.removeEventListener('focusin', onFocus, true);
  blurActive();
  document.documentElement.classList.add('pocket-on');
  document.body.appendChild(overlay);
}

/**
 * ms 뒤 자동 주머니 모드. 그 사이 화면을 누르거나 다른 화면으로 가면 취소.
 * targetHash: 이 화면에 있을 때만 전환
 */
export function schedulePocket(ms: number, targetHash: string, reason: PocketReason = 'pass') {
  let t: any = null;
  const cleanup = () => {
    clearTimeout(t);
    document.removeEventListener('pointerdown', cancel, true);
    window.removeEventListener('hashchange', onHash);
  };
  const cancel = () => cleanup();
  const onHash = () => { if (location.hash !== targetHash) cleanup(); };
  document.addEventListener('pointerdown', cancel, true);
  window.addEventListener('hashchange', onHash);
  t = setTimeout(() => { cleanup(); if (location.hash === targetHash) void enterPocketMode(reason); }, ms);
}

/** 주머니 모드 버튼 */
export function pocketButton(_rm?: Measurement): HTMLElement {
  return h('button', { class: 'btn small', onclick: () => void enterPocketMode('manual') }, '주머니 모드');
}
