// 반전법 보정 마법사 (2방향 / 4방향)
import { h, toast, fmt, svg, html } from '../dom';
import { coverGuideHTML } from '../../viz/guides';
import { screen, sensorGate } from '../layout';
import { app, loadState } from '../state';
import { captureWidget } from '../capture';
import { computeOffset } from '../../math/calibration';
import { saveCalibration, saveSettings } from '../../db/repo';
import { onLeave, go } from '../router';
import { V3, DEG } from '../../math/vec';
import { HeadingSnap, BREAK_REASON_LABEL } from '../../sensor/heading';
import { sensors } from '../../sensor/hub';
import { configureHeading } from '../state';

function rotPicto(deg: number): string {
  return `<svg viewBox="0 0 200 150" width="200" height="150">
    <rect x="10" y="10" width="180" height="130" fill="#f4f1e8" stroke="#444" stroke-width="2"/>
    <rect x="70" y="25" width="60" height="100" fill="none" stroke="#999" stroke-dasharray="5 4" stroke-width="2"/>
    <g transform="translate(100 75) rotate(${deg})">
      <rect x="-26" y="-46" width="52" height="92" rx="7" fill="#1d2433"/>
      <rect x="-21" y="-38" width="42" height="72" rx="2" fill="#7fb3ff"/>
      <path d="M0 -30 L9 -16 L-9 -16 Z" fill="#1d2433"/>
      <text x="0" y="8" font-size="12" text-anchor="middle" font-weight="700" fill="#1d2433">위</text>
    </g>
    <text x="100" y="146" font-size="11" text-anchor="middle" fill="#555">점선 = 처음 놓은 위치 표시선</text>
  </svg>`;
}

export function calibrateScreen(): HTMLElement {
  const body = h('div');
  let method: '2POS' | '4POS' = '2POS';
  const readings: V3[] = [];
  const snaps: (HeadingSnap | undefined)[] = [];
  let cw: ReturnType<typeof captureWidget> | null = null;
  onLeave(() => cw?.destroy());

  const intro = () => {
    const b2 = h('button', { class: 'seg on', onclick: () => { method = '2POS'; b2.classList.add('on'); b4.classList.remove('on'); } }, '2방향');
    const b4 = h('button', { class: 'seg', onclick: () => { method = '4POS'; b4.classList.add('on'); b2.classList.remove('on'); } }, '4방향 (흔들림 검사)');
    body.replaceChildren(h('div', { class: 'card' },
      h('h3', null, `보정 · ${app.settings.mountProfile}`),
      h('details', { class: 'more' }, h('summary', null, '이런 케이스는 측정할 수 없습니다'), html(coverGuideHTML(true))),
      h('ol', { class: 'steps' },
        h('li', null, '깨끗하고 흔들리지 않는 평면(정반 권장, 없으면 평평한 강판)을 고르세요. 수평일 필요는 없습니다.'),
        h('li', null, '휴대폰을 놓고, 휴대폰 둘레를 따라 위치 표시선(분필·마커)을 그리세요.'),
        h('li', null, '앱 안내에 따라 같은 자리에서 휴대폰을 돌려 가며 측정합니다.')),
      h('p', { class: 'hint' }, '카메라 돌출부 때문에 휴대폰이 흔들리면 평판 지그(얇은 알루미늄판 등)에 고정해 쓰고, 설정에서 케이스 상태를 「알루미늄 지그판」으로 바꾸세요.'),
      h('div', { class: 'segbar' }, b2, b4),
      h('button', { class: 'btn primary big', onclick: () => step(0) }, '시작')));
  };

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
      h('h3', null, `${i + 1} / ${angles.length} — ${angles[i] === 0 ? '처음 위치' : `처음 위치에서 ${angles[i]}° 돌린 위치`}`),
      svg(rotPicto(angles[i])),
      h('p', null, angles[i] === 0 ? '표시선 안에 휴대폰을 놓고 손을 떼세요.' : `같은 자리(표시선 중심)에서 휴대폰을 시계방향으로 ${angles[i]}° 돌려 놓고 손을 떼세요.`),
      cw.el));
  };

  /** 돌린 각도를 자이로가 몇 도로 읽었는지로 자이로 단위·배율 확인 (§16) */
  const gyroCheck = async (): Promise<HTMLElement | null> => {
    const n = method === '2POS' ? 2 : 4;
    const ss = snaps.slice(0, n);
    if (ss.some((x) => !x) || ss[0]!.gyro === 'NONE') return h('tr', null, h('th', null, '자이로'), h('td', { class: 'warn-text' }, '값 없음 · 방향 이어받기를 쓸 수 없습니다'));
    if (ss.some((x) => !x!.chain || x!.chain !== ss[0]!.chain)) {
      const why = sensors.heading.breakReason ? BREAK_REASON_LABEL[sensors.heading.breakReason] : '';
      return h('tr', null, h('th', null, '자이로 확인'), h('td', { class: 'warn-text' }, `도중에 끊겨 확인 못 함${why ? ` (원인: ${why})` : ''}`));
    }
    const expected = method === '2POS' ? 180 : 270;
    const read = Math.abs(ss[n - 1]!.turnDeg - ss[0]!.turnDeg);
    const s0 = app.settings;
    let unitScale = s0.gyroUnitScale;
    let readDeg = read;
    if (read > expected / 57.3 * 0.85 && read < expected / 57.3 * 1.15) { unitScale = s0.gyroUnitScale * (180 / Math.PI); readDeg = read * (180 / Math.PI); }
    else if (read > expected * 57.3 * 0.85 && read < expected * 57.3 * 1.15) { unitScale = s0.gyroUnitScale * DEG; readDeg = read * DEG; }
    const ok = Math.abs(readDeg - expected) <= expected * 0.07;
    await saveSettings({ gyroStatus: ok ? 'OK' : 'BAD', gyroCheckDeg: readDeg, gyroCheckedAt: Date.now(), ...(ok ? { gyroUnitScale: unitScale, gyroUnitLocked: true } : {}) });
    configureHeading();
    return h('tr', null, h('th', null, '자이로 확인'),
      h('td', { class: ok ? '' : 'err-text' }, `${expected}° 돌림을 ${fmt(readDeg, 1)}°로 읽음 ${ok ? '✓' : '— 방향 이어받기 사용 안 함'}`));
  };

  const finish = async () => {
    cw?.destroy();
    const gyroRow = await gyroCheck();
    const res = computeOffset(readings.slice(0, method === '2POS' ? 2 : 4));
    const bad = res.residualDeg !== undefined && res.residualDeg > app.settings.calResidualThrDeg;
    body.replaceChildren(h('div', { class: 'card' },
      h('h3', null, '보정 결과'),
      h('table', { class: 'kv' },
        h('tr', null, h('th', null, 'x축 오프셋'), h('td', null, `${fmt(res.ox, 3)}°`)),
        h('tr', null, h('th', null, 'y축 오프셋'), h('td', null, `${fmt(res.oy, 3)}°`)),
        res.residualDeg !== undefined ? h('tr', null, h('th', null, '4방향 잔차'), h('td', { class: bad ? 'err-text' : '' }, `${fmt(res.residualDeg, 3)}°`)) : null,
        gyroRow),
      bad ? h('div', { class: 'warnbox' }, h('b', null, '잔차가 큽니다.'), h('p', null, '바닥면이 흔들리거나 휴대폰이 돌출부 위에서 흔들립니다. 지그판을 쓰거나 바닥을 바꿔 다시 보정하세요.')) : null,
      Math.hypot(res.ox, res.oy) > 3 ? h('div', { class: 'warnbox' }, h('p', null, '오프셋이 3°를 넘습니다. 돌출부가 큰 케이스로 보입니다. 지그판 사용을 권장합니다.')) : null,
      h('div', { class: 'row gap' },
        h('button', { class: 'btn', onclick: () => { readings.length = 0; intro(); } }, '다시 보정'),
        h('button', { class: 'btn primary', disabled: bad, onclick: async () => {
          if (!app.device) return;
          await saveCalibration({ deviceId: app.device.id, mountProfile: app.settings.mountProfile, ox: res.ox, oy: res.oy, residualDeg: res.residualDeg, method: res.method });
          await saveSettings({});
          await loadState();
          toast('보정값을 저장했습니다.', 'ok');
          go('#/');
        } }, '저장'))));
  };

  if (!app.device) { setTimeout(() => go('#/setup')); return screen('보정', '#/', h('p', null, '초기 설정으로 이동합니다…')); }
  body.append(sensorGate(() => { intro(); }));
  return screen('보정', '#/', body);
}
