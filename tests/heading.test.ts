// §16 자이로 방향 이어받기: 추적기 정확도, 단위 판별, 끊김, 방위 정렬, 범위 판정
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { V3, DEG, angleBetweenDeg, normalize, add } from '../src/math/vec';
import { HeadingTracker, headingDelta, headingOf, yawAlignedRef, wrap180, DEFAULT_HEADING_MODEL, HeadingSnap } from '../src/sensor/heading';
import { SimulatorSource, simState, simPose } from '../src/sensor/source';
import { evaluate, alignSensitivityDeg, RootInfo } from '../src/math/compare';

const G0 = 9.80665;
const ROOT: RootInfo = { edge: 'Y+', labelPlus: '오른쪽', labelMinus: '왼쪽' };

/** 시뮬레이터 → 추적기 하니스 (가상 시계) */
function harness() {
  const src = new SimulatorSource();
  const tr = new HeadingTracker();
  let t = 1000;
  let win: V3[] = [];
  src.onSample((a, tt, w) => {
    const m = Math.hypot(a[0], a[1], a[2]);
    const up: V3 = [a[0] / m, a[1] / m, a[2] / m];
    tr.update(up, m / G0, w, tt);
    win.push(up);
    if (win.length > 90) win.shift();
  });
  const run = (ms: number) => { const end = t + ms; while (t < end) { t += 16.7; src.tick(t); } };
  const mean = (): V3 => normalize(win.reduce((s, u) => add(s, u), [0, 0, 0] as V3));
  return { src, tr, run, mean, jump: (ms: number) => { t += ms; } };
}

function resetSim() {
  Object.assign(simState, {
    faceAX: 0, faceAY: 0, fineAX: 0, fineAY: 0, yawDeg: 0, pieceYawDeg: 0, caseOx: 0, caseOy: 0, noiseDeg: 0.08,
    vibrateUntil: 0, wobbleUntil: 0, invertSign: false, gyroBias: [0.04, -0.03, 0.05], gyroNoise: 0.05, gyroRad: false, gyroInvert: false, noGyro: false,
  });
}

/** 기준 측정 → 흔들며 이동 → 다른 방향으로 대상 측정 */
function scenario(pieceYaw: number, fine: [number, number], carryMs = 20000) {
  resetSim();
  simState.faceAX = 4.5; simState.faceAY = 2;
  const H = harness();
  H.run(3000);
  const uRef = H.mean();
  const a = H.tr.snapshot();
  // 들고 이동: 시뮬레이터는 wobbleUntil 이 바뀐 틱부터 흔든다 (가상 시계 기준)
  const t0 = (H.src as any).prevT as number;
  simState.wobbleUntil = t0 + carryMs;
  simState.pieceYawDeg = pieceYaw;
  simState.fineAX = fine[0]; simState.fineAY = fine[1];
  H.run(carryMs + 3000);
  const uTgt = H.mean();
  const b = H.tr.snapshot();
  return { H, uRef, uTgt, a, b };
}

/** 참 θ: 두 면의 법선 사이 각 (W 기준) */
function trueTheta(ax1: number, ay1: number, ax2: number, ay2: number) {
  const n = (ax: number, ay: number): V3 => normalize([-Math.tan(ay * DEG), Math.tan(ax * DEG), 1]);
  return angleBetweenDeg(n(ax1, ay1), n(ax2, ay2));
}

test('방위 정렬: 같은 면에서 휴대폰만 돌리면 θ = 0 (헤딩 정의와 정확히 일치)', () => {
  for (const phi of [17, 73, -120, 179]) {
    const Rr = simPose({ ax: 6, ay: -3, psi: 0, ox: 0, oy: 0 }, null);
    const Rt = simPose({ ax: 6, ay: -3, psi: phi, ox: 0, oy: 0 }, null);
    const ur: V3 = [Rr[6], Rr[7], Rr[8]];
    const ut: V3 = [Rt[6], Rt[7], Rt[8]];
    const d = wrap180(headingOf(Rt, ut) - headingOf(Rr, ur));
    assert.ok(angleBetweenDeg(yawAlignedRef(ur, ut, d), ut) < 1e-7, `phi ${phi}`);
    assert.ok(angleBetweenDeg(ur, ut) > 1, '정렬 전에는 차이가 큼');
  }
});

test('방위 정렬: 다른 면이면 참 θ를 복원', () => {
  const Rr = simPose({ ax: 4.5, ay: 2, psi: 0, ox: 0, oy: 0 }, null);
  const Rt = simPose({ ax: 4.8, ay: 1.8, psi: 81, ox: 0, oy: 0 }, null);
  const ur: V3 = [Rr[6], Rr[7], Rr[8]];
  const ut: V3 = [Rt[6], Rt[7], Rt[8]];
  const d = wrap180(headingOf(Rt, ut) - headingOf(Rr, ur));
  const th = angleBetweenDeg(yawAlignedRef(ur, ut, d), ut);
  assert.ok(Math.abs(th - trueTheta(4.5, 2, 4.8, 1.8)) < 2e-3, `${th}`);
});

test('추적기: 20초 흔들며 이동 후 73° 다른 방향 → 참 θ 복원', () => {
  const { uRef, uTgt, a, b } = scenario(73, [0.2, -0.1]);
  const hd = headingDelta(a, b, DEFAULT_HEADING_MODEL);
  assert.equal(hd.known, true);
  const th = angleBetweenDeg(yawAlignedRef(uRef, uTgt, hd.dPsiDeg), uTgt);
  const truth = trueTheta(4.5, 2, 4.7, 1.9);
  assert.ok(Math.abs(th - truth) < 0.05, `θ ${th} vs ${truth}`); // 가속도 평균 잡음만으로 최대 ~0.04° (25회 시험)
  // 방향을 무시한 옛 계산은 크게 틀림
  assert.ok(angleBetweenDeg(uRef, uTgt) > 3);
  // 불확실성 모델이 실제 방위 오차보다 큼 (참 방위는 headingOf 로 직접 계산)
  assert.ok(hd.uncDeg > 0.2 && hd.uncDeg < 10, `unc ${hd.uncDeg}`);
});

test('추적기: 제자리로 돌아오면 방위 차이 ≈ 0 (경로 무관)', () => {
  const { a, b } = scenario(0, [0, 0], 30000);
  const hd = headingDelta(a, b, DEFAULT_HEADING_MODEL);
  assert.equal(hd.known, true);
  assert.ok(Math.abs(hd.dPsiDeg) < 0.5, `closure ${hd.dPsiDeg}`);
  assert.ok(Math.abs(hd.dPsiDeg) < hd.uncDeg, '예상 오차 안');
});

test('추적기: rad/s 로 보고하는 브라우저를 자세 변화로 판별', () => {
  resetSim();
  simState.gyroRad = true;
  const H = harness();
  let detected: number | null = null;
  H.tr.onUnitDetected = (g) => { detected = g.scale; };
  H.run(1500);
  const t0 = (H.src as any).prevT as number;
  simState.wobbleUntil = t0 + 15000;
  H.run(16000);
  assert.equal(detected, 1);
  assert.equal(H.tr.unitScale, 1);
  assert.equal(H.tr.sign, 1);
});

test('추적기: 부호가 반대인 자이로를 판별하고 그 뒤로 정확히 추적', () => {
  resetSim();
  simState.gyroInvert = true;
  const H = harness();
  H.run(1500);
  let t0 = (H.src as any).prevT as number;
  simState.wobbleUntil = t0 + 15000;
  H.run(17000);
  assert.equal(H.tr.sign, -1);
  assert.equal(H.tr.unitScale, DEG);
  // 판별 이후 측정: 기준 → 이동 → 다른 방향
  simState.faceAX = 3; simState.faceAY = -2;
  H.run(3000);
  const uRef = H.mean();
  const a = H.tr.snapshot();
  t0 = (H.src as any).prevT as number;
  simState.wobbleUntil = t0 + 10000;
  simState.pieceYawDeg = -110;
  H.run(13000);
  const uTgt = H.mean();
  const hd = headingDelta(a, H.tr.snapshot(), DEFAULT_HEADING_MODEL);
  assert.equal(hd.known, true);
  assert.ok(angleBetweenDeg(yawAlignedRef(uRef, uTgt, hd.dPsiDeg), uTgt) < 0.05);
});

test('추적기: 자이로 없음 / 샘플 끊김 → 방향 모름', () => {
  resetSim();
  simState.noGyro = true;
  let H = harness();
  H.run(1000);
  const s1 = H.tr.snapshot();
  assert.equal(s1.gyro, 'NONE');
  assert.equal(headingDelta(s1, s1, DEFAULT_HEADING_MODEL).known, false);
  resetSim();
  H = harness();
  H.run(1000);
  const a = H.tr.snapshot();
  H.jump(2000); // 화면 꺼짐 등으로 2초 공백
  H.run(1000);
  const b = H.tr.snapshot();
  const hd = headingDelta(a, b, DEFAULT_HEADING_MODEL);
  assert.equal(hd.known, false);
  assert.equal(hd.reason, 'LOST');
});

test('추적기: 정지 중에는 방위가 흐르지 않음 (바이어스 재추정)', () => {
  resetSim();
  simState.gyroBias = [0.3, -0.2, 0.4]; // 큰 바이어스
  const H = harness();
  H.run(2000);
  const a = H.tr.snapshot();
  H.run(120000); // 2분 가만히
  const b = H.tr.snapshot();
  assert.ok(Math.abs(wrap180(b.yawDeg - a.yawDeg)) < 0.2, `drift ${b.yawDeg - a.yawDeg}`);
});

test('범위 판정: 방위를 모르면 기울기 크기만으로', () => {
  const tilt = (ax: number, ay: number): V3 => normalize([-Math.tan(ay * DEG), Math.tan(ax * DEG), 1]);
  // 기준 0.05° (거의 수평), 대상 0.2° → θ ∈ [0.15, 0.25] → 합격 확정
  let e = evaluate({ uRef: tilt(0.05, 0), uTgt: tilt(0, 0.2), tolAngleDeg: 0.3, root: ROOT, sigmaThr: 0.26, heading: { known: false, uncDeg: 180 } });
  assert.equal(e.pass, true);
  assert.ok(Math.abs(e.thetaLoDeg! - 0.15) < 1e-3 && Math.abs(e.thetaHiDeg! - 0.25) < 1e-3);
  // 기준 2°, 대상 2.1° → θ ∈ [0.1, 4.1] → 판정 불가, 수정 안내 없음
  e = evaluate({ uRef: tilt(2, 0), uTgt: tilt(2.1, 0), tolAngleDeg: 0.3, root: ROOT, sigmaThr: 0.26, heading: { known: false, uncDeg: 180 } });
  assert.equal(e.pass, false);
  assert.equal(e.undetermined, true);
  assert.ok(e.codes.includes('UNDET'));
  assert.equal(e.steps.length, 0);
  // 기준 1°, 대상 2° → θ ≥ 1 → 불합격 확정
  e = evaluate({ uRef: tilt(1, 0), uTgt: tilt(2, 0), tolAngleDeg: 0.3, root: ROOT, sigmaThr: 0.26, heading: { known: false, uncDeg: 180 } });
  assert.equal(e.undetermined, false);
  assert.equal(e.pass, false);
});

test('범위 판정: 방위 불확실성 → θ ± 오차 한계', () => {
  const tilt = (ax: number, ay: number): V3 => normalize([-Math.tan(ay * DEG), Math.tan(ax * DEG), 1]);
  const uRef = tilt(3, 0);
  const eb = alignSensitivityDeg(3, 2); // δψ 2° → ±0.105°
  // θ 0.2 + eb(≈0.105) > 0.3 → 판정 불가지만 방향 안내는 있음
  let e = evaluate({ uRef, uTgt: tilt(3.2, 0), tolAngleDeg: 0.3, root: ROOT, sigmaThr: 0.26, heading: { known: true, uncDeg: 2 } });
  assert.ok(Math.abs(e.errBoundDeg! - eb) < 1e-9);
  assert.equal(e.undetermined, true);
  assert.ok(e.steps.length > 0);
  assert.ok(e.notes[0].includes('더 맞추면'));
  // θ 0.1 + 0.105 ≤ 0.3 → 합격
  e = evaluate({ uRef, uTgt: tilt(3.1, 0), tolAngleDeg: 0.3, root: ROOT, sigmaThr: 0.26, heading: { known: true, uncDeg: 2 } });
  assert.equal(e.pass, true);
  // θ 0.6 − 0.105 > 0.3 → 불합격 확정
  e = evaluate({ uRef, uTgt: tilt(3.6, 0), tolAngleDeg: 0.3, root: ROOT, sigmaThr: 0.26, heading: { known: true, uncDeg: 2 } });
  assert.equal(e.pass, false);
  assert.equal(e.undetermined, false);
  // heading 생략 = 옛 동작
  e = evaluate({ uRef, uTgt: tilt(3.2, 0), tolAngleDeg: 0.3, root: ROOT, sigmaThr: 0.26 });
  assert.equal(e.pass, true);
  assert.equal(e.errBoundDeg, 0);
});

test('스냅샷 비교: 구간이 다르면 모름, 같으면 불확실성 누적', () => {
  const base: HeadingSnap = { chain: 'x-1', yawDeg: 10, turnDeg: 0, accDeg: 0, gyro: 'OK', t: 0 };
  const later: HeadingSnap = { chain: 'x-1', yawDeg: -80, turnDeg: -450, accDeg: 1.5, gyro: 'OK', t: 60000 };
  const hd = headingDelta(base, later, DEFAULT_HEADING_MODEL);
  assert.equal(hd.known, true);
  assert.equal(hd.dPsiDeg, -90);
  assert.ok(Math.abs(hd.uncDeg - (0.2 + 1.5 + 4.5)) < 1e-9); // 배율 1% × 450°
  assert.equal(headingDelta(base, { ...later, chain: 'x-2' }, DEFAULT_HEADING_MODEL).known, false);
  assert.equal(headingDelta(base, { ...later, gyro: 'BAD' }, DEFAULT_HEADING_MODEL).reason, 'GYRO_BAD');
});

// ── v1.6.1: 브라우저 rotationRate 축 (규격·구현: alpha = x, beta = y, gamma = z, deg/s) ──
import { rotationRateVec, DeviceMotionSource } from '../src/sensor/source';
import { rotMat, matMul as mm, transpose as tp, RAD as R2D } from '../src/math/vec';
import { rotVecOf } from '../src/sensor/heading';

test('rotationRate: alpha=x, beta=y, gamma=z (규격 예: 평평한 휴대폰으로 오른쪽으로 돌면 gamma < 0)', () => {
  assert.deepEqual(rotationRateVec({ alpha: 1, beta: 2, gamma: -3 }), [1, 2, -3]);
  assert.equal(rotationRateVec({ alpha: null, beta: 0, gamma: 0 }), null);
  assert.equal(rotationRateVec(null), null);
});

test('보정 180° 돌림을 실제 브라우저 이벤트 형식으로 넣어도 추적이 끊기지 않고 180°로 읽음', () => {
  const tr = new HeadingTracker();
  const src = new DeviceMotionSource();
  let now = 0;
  const realNow = performance.now.bind(performance);
  (performance as any).now = () => now;
  try {
    src.onSample((a, t, w) => { const m = Math.hypot(...a); tr.update([a[0] / m, a[1] / m, a[2] / m], m / G0, w, t); });
    const handler = (src as any).handler as (ev: any) => void;
    const base = rotMat([1, 0, 0], 1 * DEG);
    const pose = (T: number) => {
      const k = Math.min(1, Math.max(0, (T - 1) / 2));
      const s = 0.5 - 0.5 * Math.cos(Math.PI * k);
      return mm(base, mm(rotMat([0, 1, 0], Math.sin(Math.PI * k) * 8 * DEG), rotMat([0, 0, 1], -180 * s * DEG)));
    };
    let a: HeadingSnap | null = null;
    for (let T = 0; T <= 5; T += 1 / 60) {
      now = 1000 + T * 1000;
      const R = pose(T), e = 1e-4;
      const w = rotVecOf(mm(tp(pose(T - e)), pose(T + e))).map((x) => (x / (2 * e)) * R2D);
      handler({ accelerationIncludingGravity: { x: R[6] * G0, y: R[7] * G0, z: R[8] * G0 }, rotationRate: { alpha: w[0], beta: w[1], gamma: w[2] } });
      if (T > 0.5 && !a) a = tr.snapshot();
    }
    const b = tr.snapshot();
    assert.equal(b.chain, a!.chain, `끊김: ${tr.breakReason}`);
    assert.ok(Math.abs(Math.abs(b.turnDeg - a!.turnDeg) - 180) < 3, `읽은 각 ${b.turnDeg - a!.turnDeg}`);
  } finally {
    (performance as any).now = realNow;
  }
});

test('같은 시각에 몰려 온 샘플은 추적을 끊지 않음', () => {
  const tr = new HeadingTracker();
  tr.update([0, 0, 1], 1, [0, 0, 0], 1000);
  tr.update([0, 0, 1], 1, [0, 0, 0], 1016);
  const c = tr.snapshot().chain;
  tr.update([0, 0, 1], 1, [0, 0, 0], 1016);
  tr.update([0, 0, 1], 1, [0, 0, 0], 1032);
  assert.equal(tr.snapshot().chain, c);
});
