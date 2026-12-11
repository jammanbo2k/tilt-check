// 주머니 모드: 화면은 켜 둔 채 터치를 막아 이동 중 방향 추적을 이어 간다 (§16)
import { h, keepAwake, vibrate } from './dom';
import { sensors } from '../sensor/hub';
import { toast } from './dom';
import { linkState } from './headingStatus';
import type { Measurement } from '../db/types';

let overlay: HTMLElement | null = null;

export async function enterPocketMode(statusText: () => string) {
  if (overlay) return;
  if (!sensors.running) {
    try { await sensors.start(); } catch (e: any) { toast(String(e?.message ?? e), 'err', 4000); return; }
  }
  await keepAwake(true);
  const status = h('div', { class: 'pk-status' }, statusText());
  const ring = h('div', { class: 'pk-ring' });
  const hint = h('div', { class: 'pk-hint' }, '길게 누르면 풀립니다');
  overlay = h('div', { class: 'pocket', role: 'dialog', 'aria-label': '주머니 모드' },
    h('div', { class: 'pk-title' }, '주머니 모드'),
    h('div', { class: 'pk-sub' }, '방향을 이어받는 중입니다. 화면을 끄거나 앱을 닫지 마세요.'),
    status, ring, hint);
  let timer: any = null;
  let held: any = null;
  const tick = setInterval(() => { status.textContent = statusText(); }, 1000);
  const release = () => { if (held) { clearTimeout(held); held = null; } ring.classList.remove('on'); };
  overlay.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ring.classList.add('on');
    held = setTimeout(() => { vibrate(40); exit(); }, 1000);
  });
  overlay.addEventListener('pointerup', release);
  overlay.addEventListener('pointercancel', release);
  overlay.addEventListener('pointerleave', release);
  overlay.addEventListener('contextmenu', (e) => e.preventDefault());
  const exit = () => {
    clearInterval(tick);
    if (timer) clearTimeout(timer);
    overlay?.remove();
    overlay = null;
    document.documentElement.classList.remove('pocket-on');
  };
  document.documentElement.classList.add('pocket-on');
  document.body.appendChild(overlay);
}

/** 주머니 모드 버튼 (기준 측정이 있으면 연결 상태를 함께 보여 줌) */
export function pocketButton(rm?: Measurement): HTMLElement {
  return h('button', { class: 'btn small', onclick: () => {
    void enterPocketMode(() => {
      if (!rm) return '이 블록의 기준 측정 전';
      const ls = linkState(rm.heading, rm.alphaDeg);
      return `${ls.title}\n${ls.detail}`;
    });
  } }, '주머니 모드');
}
