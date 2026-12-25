// 반전법 보정 마법사 (2방향 / 4방향)
import { h, toast, fmt, svg, html, keepAwake } from '../dom';
import { coverGuideHTML } from '../../viz/guides';
import { screen, sensorGate } from '../layout';
import { app, loadState } from '../state';
import { captureWidget } from '../capture';
import { computeOffset } from '../../math/calibration';
import { saveCalibration, saveSettings } from '../../db/repo';
import { onLeave, go } from '../router';
import { V3, DEG, RAD, matMul, rotMat, rotFromTo, transpose, normalize, norm } from '../../math/vec';
import { HeadingSnap, BREAK_REASON_LABEL, rotVecOf } from '../../sensor/heading';
import type { Settings } from '../../db/types';
import { sensors } from '../../sensor/hub';
import { configureHeading } from '../state';

function rotPicto(deg: number): string {
  return `<svg viewBox="0 0 200 144" width="220" height="158">
    <rect x="10" y="10" width="180" height="130" fill="#f4f1e8" stroke="#444" stroke-width="2"/>
    <rect x="70" y="25" width="60" height="100" fill="none" stroke="#999" stroke-dasharray="5 4" stroke-width="2"/>
    <g transform="translate(100 75) rotate(${deg})">
      <rect x="-26" y="-46" width="52" height="92" rx="7" fill="#1d2433"/>
      <rect x="-21" y="-38" width="42" height="72" rx="2" fill="#7fb3ff"/>
      <path d="M0 -30 L9 -16 L-9 -16 Z" fill="#1d2433"/>
      <text x="0" y="8" font-size="12" text-anchor="middle" font-weight="700" fill="#1d2433">위</text>
    </g>
  </svg>`;
}

export function calibrateScreen(_p?: Record<string, string>, q?: URLSearchParams): HTMLElement {
  const body = h('div');
  // ?gyro=1: 보정값은 두고 방향 확인만 (가파른 블록에서 기준을 잰 뒤 안내, §26)
  const gyroOnly = q?.get('gyro') === '1';
  const back = q?.get('return') || '#/';
  let method: '2POS' | '4POS' = '2POS';
  const readings: V3[] = [];
  const snaps: (HeadingSnap | undefined)[] = [];
  let cw: ReturnType<typeof captureWidget> | null = null;
  onLeave(() => { cw?.destroy(); keepAwake(false); });

  const intro = () => {
    const b2 = h('button', { class: 'seg on', onclick: () => { method = '2POS'; b2.classList.add('on'); b4.classList.remove('on'); } }, '2방향');
    const b4 = h('button', { class: 'seg', onclick: () => { method = '4POS'; b4.classList.add('on'); b2.classList.remove('on'); } }, '4방향 (흔들림 검사)');
    body.replaceChildren(h('div', { class: 'card' },
      h('h3', null, '평평한 곳에서 하세요'),
      svg(rotPicto(0)),
      h('ol', { class: 'steps big-steps' }, h('li', null, '놓고 기다리기'), h('li', null, '같은 자리에서 반 바퀴 돌려 놓기')),
      h('button', { class: 'btn primary big', onclick: () => begin() }, '시작'),
      h('details', { class: 'more-inline' }, h('summary', null, '자세히'),
        h('p', { class: 'hint' }, `케이스: ${app.settings.mountProfile}. 휴대폰 둘레를 분필로 표시하면 같은 자리에 놓기 쉽습니다. 흔들리면 얇은 평판에 고정하세요.`),
        h('div', { class: 'segbar' }, b2, b4), html(coverGuideHTML(true)))));
  };
  /** 돌리는 동안 화면이 꺼지면 방향 추적이 끊기므로 켜 둔다 */
  const begin = () => { void keepAwake(true); step(0); };
  const gyroIntro = () => body.replaceChildren(h('div', { class: 'card' },
    h('h3', null, '평평한 곳에서 하세요'),
    h('ol', { class: 'steps big-steps' }, h('li', null, '놓고 기다리기'), h('li', null, '같은 자리에서 반 바퀴 돌려 놓기')),
    h('button', { class: 'btn primary big', onclick: () => begin() }, '시작')));

  const step = (i: number) => {
    const angles = method === '2POS' ? [0, 180] : [0, 90, 180, 270];
    if (i >= angles.length) { finish(); return; }
    cw?.destroy();
    cw = captureWidget({
      useCal: false,
      buttonLabel: `${angles[i]}° 위치 캡처`,
      onCapture: (pt) => {
        readings[i] = pt.uRaw;
        snaps[i] = pt.heading;
        setTimeout(() => step(i + 1), 700);
      },
    });
    body.replaceChildren(h('div', { class: 'card' },
      h('h3', null, `${i + 1} / ${angles.length}  ${angles[i] === 0 ? '놓고 손을 떼세요' : angles[i] === 180 ? '반 바퀴 돌려 놓으세요' : `${angles[i]}° 돌려 놓으세요`}`),
      svg(rotPicto(angles[i])),
      cw.el));
  };

  /**
   * 돌린 각도를 휴대폰이 몇 도로 읽었는지로 방향 이어받기를 확인 (§16, §26).
   * 운영체제 자세와 앱 적분을 따로 확인하고, 하나라도 맞으면 통과.
   */
  const gyroCheck = async (): Promise<{ row: HTMLElement; ok: boolean; why: string }> => {
    const n = method === '2POS' ? 2 : 4;
    const expected = method === '2POS' ? 180 : 270;
    const ss = snaps.slice(0, n);
    const row = (cls: string, text: string) => h('tr', null, h('th', null, '방향 확인'), h('td', { class: cls }, text));
    if (ss.some((x) => !x)) return { row: row('warn-text', '값 없음'), ok: false, why: '방향 값을 받지 못했습니다' };
    if ((ss[0]!.alt ?? ss[0]!).gyro === 'NONE') return { row: row('warn-text', '자이로 없음'), ok: false, why: '이 휴대폰(브라우저)에서 자이로 값을 받을 수 없습니다' };
    // 놓은 면이 기울어 있어도 맞게: 이어진 두 자세의 상대 회전각을 더한다
    const pose = (k: number, s: HeadingSnap) => matMul(rotMat([0, 0, 1], s.yawDeg * DEG), rotFromTo(normalize(readings[k]), [0, 0, 1]));
    const turned = (list: HeadingSnap[]) => list.slice(1).reduce((sum, s, k) => sum + norm(rotVecOf(matMul(transpose(pose(k, list[k])), pose(k + 1, s)))) * RAD, 0);
    const sameChain = (list: (HeadingSnap | undefined)[]): list is HeadingSnap[] => list.every((x) => !!x?.chain && x.chain === list[0]!.chain);
    const patch: Partial<Settings> = {};
    let best: { ok: boolean; deg: number } | undefined;
    const os = ss.map((x) => (x!.src === 'os' ? x : undefined));
    if (sameChain(os)) {
      const deg = turned(os);
      const ok = Math.abs(deg - expected) <= 5;
      Object.assign(patch, { osStatus: ok ? 'OK' : 'BAD', osCheckDeg: deg });
      // 읽은 각이 어긋난 만큼 배율 오차로 잡는다 (놓은 오차가 섞여 있어 안전한 쪽)
      if (ok) patch.osModel = { ...app.settings.osModel, scalePct: Math.max(1, (Math.abs(deg - expected) / expected) * 100) };
      best = { ok, deg };
    }
    const ap = ss.map((x) => (x!.src === 'os' ? x!.alt : x));
    if (sameChain(ap)) {
      const read = Math.abs(ap[n - 1].turnDeg - ap[0].turnDeg);
      let unitScale = app.settings.gyroUnitScale;
      let deg = turned(ap);
      if (read > expected / 57.3 * 0.85 && read < expected / 57.3 * 1.15) { unitScale *= RAD; deg = read * RAD; }
      else if (read > expected * 57.3 * 0.85 && read < expected * 57.3 * 1.15) { unitScale *= DEG; deg = read * DEG; }
      const ok = Math.abs(deg - expected) <= 5;
      Object.assign(patch, { gyroStatus: ok ? 'OK' : 'BAD', gyroCheckDeg: deg, ...(ok ? { gyroUnitScale: unitScale, gyroUnitLocked: true } : {}) });
      if (!best?.ok) best = { ok, deg };
    }
    if (!best) {
      const why = sensors.heading.breakReason ? BREAK_REASON_LABEL[sensors.heading.breakReason] : '';
      return { row: row('warn-text', `도중에 끊김${why ? ` (${why})` : ''}`), ok: false, why: '휴대폰을 돌리는 동안 방향 추적이 끊겼습니다' };
    }
    await saveSettings({ ...patch, gyroCheckedAt: Date.now() });
    configureHeading();
    return { row: row(best.ok ? '' : 'err-text', `${expected}° 돌림을 ${fmt(best.deg, 1)}°로 읽음${best.ok ? ' ✓' : ''}`), ok: best.ok, why: `${expected}° 돌렸는데 ${fmt(best.deg, 0)}°로 읽었습니다. 표시선에 맞춰 정확히 반대로 놓았는지 확인하세요` };
  };

  const finish = async () => {
    cw?.destroy();
    keepAwake(false);
    const gc = await gyroCheck();
    const retry = () => { readings.length = 0; snaps.length = 0; method = '2POS'; begin(); };
    if (gyroOnly) {
      if (gc.ok) { toast('방향 확인을 마쳤습니다.', 'ok'); go(back); return; }
      body.replaceChildren(h('div', { class: 'card' }, h('h3', null, '↻ 다시 하세요'),
        h('p', null, `${gc.why}.`), 
        h('div', { class: 'row gap' }, h('button', { class: 'btn primary', onclick: retry }, '다시 하기'), h('a', { class: 'btn', href: back }, '나중에'))));
      return;
    }
    const res = computeOffset(readings.slice(0, method === '2POS' ? 2 : 4));
    const bad = res.residualDeg !== undefined && res.residualDeg > app.settings.calResidualThrDeg;
    body.replaceChildren(h('div', { class: `verdict hero ${bad || !gc.ok ? 'undet' : 'pass'}` }, h('div', { class: 'v-ico', 'aria-hidden': 'true' }, bad || !gc.ok ? '↻' : '✔'),
      h('div', null, h('div', { class: 'v-title' }, bad || !gc.ok ? '다시 하기' : '보정 완료'))),
    h('div', { class: 'card' },
      bad ? h('p', { class: 'one-line' }, '휴대폰이 흔들립니다. 다른 자리에서 다시 하세요.')
        : gc.ok ? null : h('div', null, h('p', { class: 'one-line' }, `${gc.why}.`), h('button', { class: 'btn primary big', onclick: retry }, '다시 하기')),
      h('details', { class: 'more-inline' }, h('summary', null, '자세히'), h('table', { class: 'kv' },
        h('tr', null, h('th', null, '보정값 x / y'), h('td', null, `${fmt(res.ox, 2)}° / ${fmt(res.oy, 2)}°`)),
        res.residualDeg !== undefined ? h('tr', null, h('th', null, '4방향 차이'), h('td', { class: bad ? 'err-text' : '' }, `${fmt(res.residualDeg, 3)}°`)) : null,
        gc.row)),
      Math.hypot(res.ox, res.oy) > 3 ? h('p', { class: 'hint' }, '카메라가 많이 튀어나온 휴대폰입니다. 얇은 평판에 고정하는 것이 좋습니다.') : null,
      h('div', { class: 'row gap' },
        gc.ok ? h('button', { class: 'btn', onclick: () => { readings.length = 0; snaps.length = 0; intro(); } }, '다시') : null,
        h('button', { class: `btn ${gc.ok ? 'primary' : ''}`, disabled: bad, onclick: async () => {
          if (!app.device) return;
          await saveCalibration({ deviceId: app.device.id, mountProfile: app.settings.mountProfile, ox: res.ox, oy: res.oy, residualDeg: res.residualDeg, method: res.method });
          await saveSettings({});
          await loadState();
          go('#/');
        } }, gc.ok ? '저장' : '그냥 저장'))));
  };

  if (!app.device) { setTimeout(() => go('#/setup')); return screen('보정', '#/', h('p', null, '초기 설정으로 이동합니다…')); }
  body.append(sensorGate(() => { if (gyroOnly) gyroIntro(); else intro(); }));
  return screen(gyroOnly ? '방향 확인' : '보정', back, body);
}
