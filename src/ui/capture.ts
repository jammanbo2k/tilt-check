// 측정 캡처 위젯: 실시간 판독, 안정 표시, 자동 캡처, 진동 시 완화 저장
import { h, beep, vibrate, fmt } from './dom';
import { sensors } from '../sensor/hub';
import { SampleWindow, StabilityTracker } from '../sensor/filter';
import { applyCalibration } from '../math/calibration';
import { deviceToPiece, AlignCode } from '../math/frames';
import { pieceAngles } from '../math/compare';
import { V3 } from '../math/vec';
import { MeasPoint } from '../db/types';
import { app } from './state';

export interface CaptureOpts {
  align?: AlignCode; // 지정 시 PIECE 좌표 값 표시
  useCal?: boolean; // 보정 적용 여부 (보정 마법사에서는 false)
  autoCapture?: boolean;
  buttonLabel?: string;
  onCapture: (pt: MeasPoint, relaxed: boolean) => void;
}

export function captureWidget(o: CaptureOpts) {
  const s = app.settings;
  const g0 = app.device?.g0 ?? 9.80665;
  const win = new SampleWindow(s.windowMs, g0, 0.02);
  const cfg = { motionThrDeg: s.motionThrDeg, semThrDeg: s.semThrDeg, holdMs: s.holdMs, minSamples: 20 };
  const tracker = new StabilityTracker({ ...cfg });
  let relaxed = false;
  let captured = false;
  let startedAt = performance.now();
  let lastUi = 0;

  const bar = h('div', { class: 'stab-bar' }, h('div', { class: 'stab-fill' }));
  const state = h('div', { class: 'stab-state' }, '센서 대기 중…');
  const vA = h('div', { class: 'big-num' }, '—');
  const vX = h('span', null, '—');
  const vY = h('span', null, '—');
  const vN = h('span', null, '—');
  const warn = h('div', { class: 'warnbox', style: { display: 'none' } },
    h('b', null, '30초 안에 안정되지 않습니다.'),
    h('p', null, '주변 진동(그라인딩·크레인·해머링)이나 휴대폰 흔들림(카메라 돌출부)을 확인하세요.'),
    h('button', { class: 'btn warn', onclick: () => { relaxed = true; tracker.cfg = { ...cfg, motionThrDeg: cfg.motionThrDeg * 3, semThrDeg: cfg.semThrDeg * 3 }; warn.style.display = 'none'; } }, '완화된 조건으로 측정 (품질 플래그 기록)'));
  const btn = h('button', { class: 'btn primary big', disabled: true, onclick: () => doCapture() }, o.buttonLabel ?? '지금 캡처');
  const el = h('div', { class: 'capture' },
    h('div', { class: 'readout' },
      h('div', null, h('div', { class: 'cap-label' }, o.align ? '면 기울기 α' : '기울기'), vA),
      h('div', { class: 'sub-read' }, h('div', null, o.align ? 'X축 둘레 ' : 'x 기울기 ', vX, '°'), h('div', null, o.align ? 'Y축 둘레 ' : 'y 기울기 ', vY, '°'), h('div', null, '샘플 ', vN))),
    bar, state, warn, btn);

  function current(): { raw: V3; corr: V3 } | null {
    const st = win.stats();
    if (!st.mean) return null;
    const corr = o.useCal === false ? st.mean : applyCalibration(st.mean, app.cal);
    return { raw: st.mean, corr };
  }

  function doCapture() {
    const st = win.stats();
    if (!st.mean || captured) return;
    captured = true;
    const corr = o.useCal === false ? st.mean : applyCalibration(st.mean, app.cal);
    const pt: MeasPoint = { uRaw: st.mean, uCorr: corr, samples: st.n, stdDeg: st.stdDeg, semDeg: st.semDeg, durationS: (performance.now() - startedAt) / 1000 };
    beep('ok', s.sound);
    vibrate([60, 40, 60]);
    btn.disabled = true;
    state.textContent = '✔ 캡처 완료';
    state.className = 'stab-state done';
    o.onCapture(pt, relaxed);
  }

  const unsub = sensors.subscribe((a, t) => {
    if (captured) return;
    win.push(a, t);
    if (t - lastUi < 120) return;
    lastUi = t;
    const st = win.stats();
    const stab = tracker.update(st, t);
    const cur = current();
    if (cur) {
      const u = o.align ? deviceToPiece(cur.corr, o.align) : cur.corr;
      const pa = pieceAngles(u);
      vA.textContent = fmt(pa.alpha, 2) + '°';
      vX.textContent = fmt(pa.aX, 2);
      vY.textContent = fmt(pa.aY, 2);
    }
    vN.textContent = `${st.n}${st.rejected ? ` (제외 ${st.rejected})` : ''}`;
    (bar.firstChild as HTMLElement).style.width = `${Math.round(stab.progress * 100)}%`;
    btn.disabled = !stab.stable;
    if (stab.ready) {
      state.textContent = '안정 — 캡처 가능';
      state.className = 'stab-state ok';
      if (o.autoCapture ?? s.autoCapture) doCapture();
    } else if (stab.stable) {
      state.textContent = `안정 확인 중… ${Math.round(stab.progress * 100)}%`;
      state.className = 'stab-state mid';
    } else {
      const why = st.n < 20 ? '샘플 수집 중' : st.stdDeg > tracker.cfg.motionThrDeg ? '움직임 감지 — 손을 떼고 기다리세요' : '평균 안정화 중';
      state.textContent = why;
      state.className = 'stab-state';
    }
    if (!relaxed && (performance.now() - startedAt) / 1000 > s.stabilityTimeoutS && !stab.stable) warn.style.display = 'block';
  });

  return {
    el,
    destroy: () => unsub(),
    reset: () => { captured = false; win.reset(); tracker.reset(); startedAt = performance.now(); state.textContent = '측정 준비'; state.className = 'stab-state'; },
    current,
  };
}
