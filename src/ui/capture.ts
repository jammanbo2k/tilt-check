// 측정 캡처 위젯: 실시간 판독, 안정 표시, 자동 캡처, 진동 시 완화 저장
import { h, beep, vibrate, fmt } from './dom';
import { sensors } from '../sensor/hub';
import { isPocket } from './pocket';
import { SampleWindow, StabilityTracker } from '../sensor/filter';
import { applyCalibration, offsetMatrix } from '../math/calibration';
import { plateSnap } from '../sensor/heading';
import { deviceToPiece, AlignCode } from '../math/frames';
import { pieceAngles } from '../math/compare';
import { V3, angleBetweenDeg } from '../math/vec';
import { MeasPoint } from '../db/types';
import { app } from './state';

export interface CaptureOpts {
  align?: AlignCode; // 지정 시 PIECE 좌표 값 표시
  useCal?: boolean; // 보정 적용 여부 (보정 마법사에서는 false)
  autoCapture?: boolean;
  buttonLabel?: string;
  manualStart?: boolean; // true: 「측정」을 눌러야 안정 판정·자동 캡처를 시작 (대상 측정, v1.10)
  needLift?: boolean; // 떼었다가 다시 놓은 것을 확인한 뒤에 잰다 (기준 두 번 놓기, §27)
  onSkip?: () => void; // needLift 때 오래 기다리면 '한 번만 재기'
  onCapture: (pt: MeasPoint, relaxed: boolean) => void;
}

/** 지금 방위 스냅샷 (보정이 있으면 뒷면 접촉판 기준으로) */
export function platedSnapshot(uRaw: V3, useCal = true) {
  const s = sensors.heading.snapshot();
  return useCal && app.cal ? plateSnap(s, uRaw, offsetMatrix(app.cal.ox, app.cal.oy)) : s;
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

  const C = 2 * Math.PI * 54;
  const ring = h('div', { class: 'ring', html: `<svg viewBox="0 0 132 132" aria-hidden="true"><circle class="rt" cx="66" cy="66" r="54"/><circle class="rp" cx="66" cy="66" r="54" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${C.toFixed(1)}"/></svg><div class="rc"><b>–</b><small></small></div>` });
  const rp = ring.querySelector('.rp') as SVGCircleElement;
  const rcB = ring.querySelector('.rc b') as HTMLElement;
  const state = h('div', { class: 'stab-state', role: 'status', 'aria-live': 'polite' }, '센서 값을 받는 중');
  const sub = h('div', { class: 'sub-read' }, ' ');
  const warn = h('div', { class: 'warnbox', style: { display: 'none', gridColumn: '1 / -1', marginTop: '6px' } },
    h('b', null, '흔들림이 멈추지 않습니다'),
    h('p', null, '주변 진동이 멈춘 뒤 측정하세요.'),
    h('button', { class: 'btn warn', onclick: () => { relaxed = true; tracker.cfg = { ...cfg, motionThrDeg: cfg.motionThrDeg * 3, semThrDeg: cfg.semThrDeg * 3 }; warn.style.display = 'none'; } }, '그래도 측정'));
  const autoOn = o.autoCapture ?? s.autoCapture;
  const btn = h('button', { class: `btn ${autoOn ? '' : 'primary'} big`, disabled: true, onclick: () => doCapture() }, o.buttonLabel ?? (autoOn ? '바로 캡처' : '캡처'));
  if (autoOn) btn.classList.add('cap-now'); // 자동으로 잡히므로 화면에서는 숨김
  // 주머니 모드가 풀린 뒤에는 휴대폰을 손에 든 채 잘못 잡히지 않게, 놓고 나서 직접 시작한다 (v1.9.1)
  let armed = true;
  const startBtn = h('button', { class: 'btn primary big cap-start', style: { display: 'none' }, onclick: () => arm() }, '측정');
  const arm = () => {
    armed = true;
    win.reset(); tracker.reset(); startedAt = performance.now();
    startBtn.style.display = 'none'; btn.style.display = '';
    state.textContent = holdText(); state.className = 'stab-state';
  };
  const disarm = () => {
    armed = false;
    win.reset(); tracker.reset(); setRing(0); rcB.textContent = '–';
    btn.style.display = 'none'; startBtn.style.display = '';
    state.textContent = '놓고 「측정」을 누르세요'; state.className = 'stab-state mid';
    sub.textContent = ' ';
  };
  const el = h('div', { class: 'capture' }, ring, h('div', { class: 'cap-side' }, state, sub), warn, btn, startBtn);
  // 가파른 면에서는 손을 떼면 미끄러지므로 안내를 바꾼다 (§26)
  let steep = false;
  const holdText = () => (steep ? '꼭 누르고 기다리세요' : '손을 떼고 기다리세요');
  const setRing = (p: number) => { rp.style.strokeDashoffset = String(C * (1 - p)); };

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
    const pt: MeasPoint = { uRaw: st.mean, uCorr: corr, samples: st.n, stdDeg: st.stdDeg, semDeg: st.semDeg, durationS: (performance.now() - startedAt) / 1000, heading: platedSnapshot(st.mean, o.useCal !== false) };
    beep('tick', s.sound);
    vibrate(40);
    btn.disabled = true;
    setRing(1);
    rcB.textContent = '✓';
    el.classList.add('done');
    state.textContent = '측정 완료';
    state.className = 'stab-state done';
    o.onCapture(pt, relaxed);
  }

  // 떼었다가 다시 놓기 기다림: 자세가 4° 넘게 바뀌거나 크게 흔들리면 떼었다고 본다
  let waitLift = !!o.needLift;
  let u0: V3 | null = null;
  let jolts = 0;
  let skipT = 0;
  const skipBtn = h('button', { class: 'btn big', style: { display: 'none' }, onclick: () => o.onSkip?.() }, '한 번만 측정');
  if (waitLift) {
    armed = false;
    btn.style.display = 'none';
    el.classList.add('lift-now');
    el.append(skipBtn);
    state.textContent = '떼었다가 같은 자리에 다시 놓으세요'; state.className = 'stab-state mid';
    skipT = window.setTimeout(() => { if (waitLift) skipBtn.style.display = ''; }, 12_000);
  }
  let pocketPaused = false;
  const unsub = sensors.subscribe((a, t) => {
    if (captured) return;
    // 주머니 모드 중에는 잡지 않는다 (주머니·책상 위에서 잘못 캡처되지 않게). 풀리면 처음부터
    if (isPocket()) {
      if (!pocketPaused) { pocketPaused = true; win.reset(); tracker.reset(); setRing(0); rcB.textContent = '–'; btn.disabled = true; state.textContent = '주머니 모드 중'; state.className = 'stab-state'; }
      return;
    }
    if (pocketPaused) { pocketPaused = false; disarm(); return; }
    if (waitLift) {
      const m = Math.hypot(a[0], a[1], a[2]) || 1;
      const u: V3 = [a[0] / m, a[1] / m, a[2] / m];
      u0 ??= u;
      if (Math.abs(m / g0 - 1) > 0.08) jolts++;
      if (angleBetweenDeg(u, u0) > 4 || jolts >= 4) { waitLift = false; skipBtn.style.display = 'none'; el.classList.remove('lift-now'); arm(); }
      return;
    }
    if (!armed) return;
    win.push(a, t);
    if (t - lastUi < 120) return;
    lastUi = t;
    const st = win.stats();
    const stab = tracker.update(st, t);
    const cur = current();
    if (cur) {
      const u = o.align ? deviceToPiece(cur.corr, o.align) : cur.corr;
      const pa = pieceAngles(u);
      steep = pa.alpha > 20 && pa.alpha < 160;
      sub.dataset.alpha = pa.alpha.toFixed(2); // 화면에는 보이지 않음 (진단용)
    }
    setRing(stab.progress);
    rcB.textContent = stab.stable ? `${Math.round(stab.progress * 100)}` : '–';
    btn.disabled = !stab.stable;
    if (stab.ready) {
      state.textContent = '멈춤 확인';
      state.className = 'stab-state ok';
      if (autoOn) doCapture();
    } else if (stab.stable) {
      state.textContent = '그대로 두세요';
      state.className = 'stab-state mid';
    } else {
      const why = st.n < 20 ? (o.manualStart ? holdText() : '센서 값을 받는 중') : st.stdDeg > tracker.cfg.motionThrDeg ? holdText() : '값을 모으는 중';
      state.textContent = why;
      state.className = 'stab-state';
    }
    if (!relaxed && (performance.now() - startedAt) / 1000 > s.stabilityTimeoutS && !stab.stable) warn.style.display = 'block';
  });

  if (o.manualStart) disarm();

  return {
    el,
    destroy: () => { clearTimeout(skipT); unsub(); },
    reset: () => { captured = false; armed = !o.manualStart; startBtn.style.display = armed ? 'none' : ''; btn.style.display = armed ? '' : 'none'; win.reset(); tracker.reset(); startedAt = performance.now(); setRing(0); rcB.textContent = '–'; el.classList.remove('done'); state.textContent = '센서 값을 받는 중'; state.className = 'stab-state'; },
    current,
  };
}
