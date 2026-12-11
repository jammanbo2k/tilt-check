// 주머니 모드: 화면은 켜 둔 채 터치를 막아 이동 중 방향 추적을 이어 간다 (§16, §17)
// 화면에는 잠금 해제 방법만 보인다. 주머니 모드 중에는 자동 캡처도 멈춘다.
import { h, stayAwake, markActivity, vibrate, toast } from './dom';
import { sensors } from '../sensor/hub';
import type { Measurement } from '../db/types';

const HOLD_MS = 1500;
let overlay: HTMLElement | null = null;

/** 주머니 모드 중인지 (캡처 위젯이 확인) */
export const isPocket = () => !!overlay;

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

export async function enterPocketMode() {
  if (overlay) return;
  if (!sensors.running) {
    try { await sensors.start(); } catch (e: any) { toast(String(e?.message ?? e), 'err', 4000); return; }
  }
  stayAwake();
  // 들고 이동하는 동안은 활동으로 본다 (30분 유휴 해제에 걸리지 않게)
  const act = setInterval(() => { if (!sensors.heading.still) markActivity(); }, 5000);
  const title = h('div', { class: 'pk-title' }, '화면을 길게 누르세요');
  const sub = h('div', { class: 'pk-sub' }, '원이 다 차면 잠금이 풀립니다');
  const ring = ringSvg();
  overlay = h('div', { class: 'pocket', role: 'dialog', 'aria-label': '주머니 모드: 화면을 길게 누르면 잠금이 풀립니다' },
    h('div', { class: 'pk-lock' }, '🔒 터치 잠김'),
    ring, title, sub);
  let held: any = null;
  let msgT: any = null;
  const reset = (early: boolean) => {
    if (held) { clearTimeout(held); held = null; }
    overlay?.classList.remove('holding');
    if (early) {
      title.textContent = '조금 더 길게 누르세요';
      clearTimeout(msgT);
      msgT = setTimeout(() => { title.textContent = '화면을 길게 누르세요'; }, 1600);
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
    clearInterval(act);
    markActivity();
    clearTimeout(msgT);
    overlay?.remove();
    overlay = null;
    document.documentElement.classList.remove('pocket-on');
  };
  document.documentElement.classList.add('pocket-on');
  document.body.appendChild(overlay);
}

/**
 * ms 뒤 자동 주머니 모드. 그 사이 화면을 누르거나 다른 화면으로 가면 취소.
 * targetHash: 이 화면에 있을 때만 전환
 */
export function schedulePocket(ms: number, targetHash: string) {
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
  t = setTimeout(() => { cleanup(); if (location.hash === targetHash) void enterPocketMode(); }, ms);
}

/** 주머니 모드 버튼 */
export function pocketButton(_rm?: Measurement): HTMLElement {
  return h('button', { class: 'btn small', onclick: () => void enterPocketMode() }, '주머니 모드');
}
