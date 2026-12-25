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
  check?: boolean; // 기준이 아니라 방향 확인으로 풀리는 상태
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
      title: level === 'lost' ? '기준을 다시 측정하세요' : level === 'warn' ? '지금 바로 측정하세요' : '준비됨',
      detail: level === 'lost' ? '시간이 지나 정확하지 않습니다' : level === 'warn' ? '더 지나면 기준을 다시 측정해야 합니다' : '',
    };
  }
  // 방향을 모르면 기울기 크기만으로 판정: 오차 한계 = 기준면 기울기
  const e = alphaRefDeg;
  if (e <= tol / 3)
    return { level: 'warn', errDeg: e, title: '준비됨', detail: '' };
  const why = !sensors.running ? '앱을 새로 열었습니다' : !sensors.heading.hasGyro ? '이 휴대폰은 방향 센서가 없습니다' : sensors.heading.status === 'BAD' ? '방향 확인이 필요합니다' : '화면이 꺼졌습니다';
  if (hd.reason === 'GYRO_BAD') return { level: 'lost', errDeg: e, title: '방향 확인을 하세요', detail: '기준은 그대로 씁니다', check: true };
  return { level: 'lost', errDeg: e, title: '기준을 다시 측정하세요', detail: why };
}

/** 블록 자세가 이 앱으로 재기에 맞는지 (기준을 잰 직후 알려 줌, §26) */
export function blockFitness(alphaDeg: number): { level: 'good' | 'care' | 'hard'; title: string; detail: string; limitDeg: number } {
  const tol = app.settings.tolAngleDeg;
  const a = Math.min(alphaDeg, 180 - alphaDeg);
  // 판정 오차가 허용치의 절반이 되는 방향 오차
  let lim = 0;
  while (lim < 90 && headingErrorBoundDeg(a, lim) < tol / 2) lim += 0.1;
  if (a <= app.settings.alphaWarnDeg) return { level: 'good', limitDeg: lim, title: '측정하기 좋은 블록', detail: '' };
  if (a <= 45) return { level: 'care', limitDeg: lim, title: '기울어진 블록', detail: '가까운 브라켓부터 측정하세요.' };
  return { level: 'hard', limitDeg: lim, title: '많이 기울어진 블록', detail: '가까운 브라켓부터 1~2분 안에 측정하세요.' };
}

/** 기준 이후 방향 연결 상태 (1초마다 갱신). pocket: 연결 중일 때 보여 줄 주머니 모드 버튼 */
export function linkLine(rm: Measurement, pocket?: () => HTMLElement, onlyProblem = false): HTMLElement {
  const el = h('div', { class: 'link-line' });
  let last = '';
  const draw = () => {
    const ls = linkState(rm.heading, rm.alphaDeg);
    const key = `${ls.level}|${ls.title}|${ls.detail}`;
    if (key === last) return;
    last = key;
    el.style.display = onlyProblem && ls.level === 'ok' ? 'none' : '';
    el.className = `link-line ${ls.level}`;
    const acts: HTMLElement[] = [];
    if (ls.level === 'lost') acts.push(ls.check ? h('a', { class: 'btn small', href: '#/calibrate?gyro=1' }, '방향 확인') : h('a', { class: 'btn small', href: '#/ref' }, '기준 측정'));
    else if (pocket) acts.push(pocket());
    el.replaceChildren(...[h('span', { class: 'link-dot', 'aria-hidden': 'true' }),
      h('div', null, h('b', null, ls.title), ls.detail ? h('span', null, ls.detail) : null),
      ...(acts.length ? [h('div', { class: 'link-actions' }, ...acts)] : [])]);
  };
  draw();
  const t = setInterval(draw, 1000);
  onLeave(() => clearInterval(t));
  return el;
}
