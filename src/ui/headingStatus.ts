// 기준 이후 방향(자이로) 연결 상태 — 홈·대상 측정·주머니 모드 공용 (§16)
import { app } from './state';
import { sensors } from '../sensor/hub';
import { headingDelta, headingErrorBoundDeg, HeadingSnap } from '../sensor/heading';
import { fmt, h } from './dom';
import { onLeave } from './router';
import type { Measurement } from '../db/types';

export interface LinkState {
  level: 'ok' | 'warn' | 'lost';
  title: string;
  detail: string;
  errDeg: number; // 지금 대상을 재면 생길 판정 오차 한계
}

/** 기준 측정(스냅샷·면 기울기)에 대해 지금 휴대폰 방향이 이어져 있는지 */
export function linkState(refSnap: HeadingSnap | undefined, alphaRefDeg: number): LinkState {
  const tol = app.settings.tolAngleDeg;
  const now = sensors.running ? sensors.heading.snapshot() : undefined;
  const hd = headingDelta(refSnap, now, app.settings.headingModel, app.settings.osModel);
  if (hd.known) {
    const e = headingErrorBoundDeg(alphaRefDeg, hd.uncDeg);
    // 오차가 허용치에 닿기 전까지는 판정할 수 있으므로 기준을 다시 재라고 하지 않는다 (v1.11: 1/2 → 0.9)
    const level = e <= tol / 2 ? 'ok' : e < 0.9 * tol ? 'warn' : 'lost';
    return {
      level, errDeg: e,
      title: level === 'lost' ? '방향 오차가 커졌습니다' : level === 'warn' ? '방향 여유가 줄었습니다' : '방향 연결됨',
      detail: level === 'warn'
        ? `지금 바로 재면 판정됩니다 (판정 오차 ±${fmt(e, 1)}°, 허용 ${fmt(tol, 1)}°)`
        : `판정 오차 ±${fmt(e, 2)}° (방향 ±${fmt(hd.uncDeg, 1)}°, 블록 기울기 ${fmt(alphaRefDeg, 1)}°)${level === 'lost' ? ' · 기준을 다시 재세요' : ''}`,
    };
  }
  // 방향을 모르면 기울기 크기만으로 판정: 오차 한계 = 기준면 기울기
  const e = alphaRefDeg;
  if (e <= tol / 3)
    return { level: 'warn', errDeg: e, title: '방향 끊김 · 블록이 거의 수평', detail: `기울기만으로도 판정됩니다 (판정 오차 ±${fmt(e, 2)}°)` };
  const why = !sensors.running ? '센서가 꺼져 있었습니다' : !sensors.heading.hasGyro ? '자이로 값이 없습니다' : sensors.heading.status === 'BAD' ? '자이로 확인 실패' : '화면이 꺼졌거나 앱이 닫혔습니다';
  return { level: 'lost', errDeg: e, title: '방향 끊김 · 기준을 다시 재세요', detail: `${why}. 블록이 ${fmt(alphaRefDeg, 1)}° 기울어 있어 방향 없이는 판정할 수 없습니다.` };
}

/** 블록 자세가 이 앱으로 재기에 맞는지 (기준을 잰 직후 알려 줌, §26) */
export function blockFitness(alphaDeg: number): { level: 'good' | 'care' | 'hard'; title: string; detail: string; limitDeg: number } {
  const tol = app.settings.tolAngleDeg;
  const a = Math.min(alphaDeg, 180 - alphaDeg);
  // 판정 오차가 허용치의 절반이 되는 방향 오차
  let lim = 0;
  while (lim < 90 && headingErrorBoundDeg(a, lim) < tol / 2) lim += 0.1;
  if (a <= app.settings.alphaWarnDeg) return { level: 'good', limitDeg: lim, title: '측정하기 좋은 자세', detail: `블록 기울기 ${fmt(a, 0)}°. 기준 한 번으로 여러 브라켓을 잴 수 있습니다.` };
  if (a <= 45) return { level: 'care', limitDeg: lim, title: '기울어진 블록', detail: `블록 기울기 ${fmt(a, 0)}°. 앱을 켠 채 가까운 브라켓부터 재세요.` };
  return { level: 'hard', limitDeg: lim, title: '가파른 블록', detail: `블록 기울기 ${fmt(a, 0)}°. 휴대폰 방향이 ${fmt(lim, 1)}°만 틀어져도 판정이 흔들립니다. 기준에서 가까운 브라켓부터 1~2분 안에 재세요.` };
}

/** 기준 이후 방향 연결 상태 (1초마다 갱신). pocket: 연결 중일 때 보여 줄 주머니 모드 버튼 */
export function linkLine(rm: Measurement, pocket?: () => HTMLElement): HTMLElement {
  const el = h('div', { class: 'link-line' });
  let last = '';
  const draw = () => {
    const ls = linkState(rm.heading, rm.alphaDeg);
    const key = `${ls.level}|${ls.title}|${ls.detail}`;
    if (key === last) return;
    last = key;
    el.className = `link-line ${ls.level}`;
    const acts: HTMLElement[] = [];
    if (ls.level === 'lost') acts.push(h('a', { class: 'btn small', href: '#/ref' }, '기준 다시 재기'));
    else if (pocket) acts.push(pocket());
    el.replaceChildren(...[h('span', { class: 'link-dot', 'aria-hidden': 'true' }),
      h('div', null, h('b', null, ls.title), h('span', null, ls.detail)),
      ...(acts.length ? [h('div', { class: 'link-actions' }, ...acts)] : [])]);
  };
  draw();
  const t = setInterval(draw, 1000);
  onLeave(() => clearInterval(t));
  return el;
}
