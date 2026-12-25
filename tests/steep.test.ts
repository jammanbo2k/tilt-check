// §26 가파른 블록: 실제 면 각도, 운영체제 자세, 화면 멈춤, 있을 수 없는 값
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { V3, M3, DEG, RAD, rotMat, matMul, transpose, matVec, angleBetweenDeg, normalize, add } from '../src/math/vec';
import { HeadingTracker, headingDelta, headingOf, wrap180, refNormalInTarget, yawAlignedRef, plateSnap, eulerToMat, matToEuler, DEFAULT_HEADING_MODEL, DEFAULT_OS_MODEL, HeadingSnap } from '../src/sensor/heading';
import { SimulatorSource, simState } from '../src/sensor/source';
import { evaluate, rootFrame } from '../src/math/compare';
import { deviceToPiece } from '../src/math/frames';
import { offsetMatrix, applyCalibration } from '../src/math/calibration';
import { similarNo } from '../src/ui/screens/piece';

const Z: V3 = [0, 0, 1];
const up = (R: M3): V3 => matVec(transpose(R), Z);
const root = { edge: 'X+' as const, labelPlus: '+', labelMinus: '-' };
/** 기준면 α° 기울임, 대상은 면 안의 축(phi) 둘레로 d° 어긋나고 휴대폰은 yaw° 돌려 놓음 */
function plates(a: number, d: number, phi: number, yaw: number) {
  const Rr = rotMat([1, 0, 0], a * DEG);
  const Rt = matMul(matMul(Rr, rotMat([Math.cos(phi * DEG), Math.sin(phi * DEG), 0], d * DEG)), rotMat(Z, yaw * DEG));
  return { Rr, Rt };
}
function judge(Rr: M3, Rt: M3, uncDeg = 0, dErr = 0) {
  const ur = up(Rr), ut = up(Rt);
  const dPsi = wrap180(headingOf(Rt, ut) - headingOf(Rr, ur)) + dErr;
  return evaluate({
    uRef: deviceToPiece(yawAlignedRef(ur, ut, dPsi), 'LEFT'), uTgt: deviceToPiece(ut, 'LEFT'),
    refNormal: deviceToPiece(refNormalInTarget(ur, ut, dPsi), 'LEFT'),
    tolAngleDeg: 3, root, sigmaThr: 0.26, heading: { known: true, uncDeg }, implausibleDeg: 10,
  });
}

test('가파른 면에서도 θ = 두 면의 실제 각도 (모든 기울기·방향)', () => {
  for (const a of [0, 4, 20, 45, 64.67, 80, 90, 115]) for (let phi = 0; phi < 360; phi += 15) for (const yaw of [0, 77, -120, 180]) for (const d of [0.5, 2.9, 3.2, 5]) {
    const { Rr, Rt } = plates(a, d, phi, yaw);
    const e = judge(Rr, Rt);
    assert.ok(Math.abs(e.thetaDeg - d) < 1e-6, `α ${a} φ ${phi} yaw ${yaw}: ${e.thetaDeg}`);
    assert.equal(e.pass, d <= 3);
  }
});

test('방향 오차가 있어도 5° 어긋난 브라켓을 합격시키지 않음 (오차가 모델 안일 때)', () => {
  for (const a of [20, 45, 64.67, 80]) for (let phi = 0; phi < 360; phi += 10) for (const err of [-2, -1, 1, 2]) {
    const { Rr, Rt } = plates(a, 5, phi, 40);
    assert.equal(judge(Rr, Rt, 2, err).pass, false, `α ${a} φ ${phi} err ${err}`);
    // 참값은 늘 표시한 범위 안
    const e = judge(Rr, Rt, 2, err);
    assert.ok(e.thetaLoDeg! - 1e-6 <= 5 && 5 <= e.thetaHiDeg! + 1e-6);
  }
});

test('수정 안내대로 돌리면 기준면과 정확히 평행 (가파른 면)', () => {
  const { r, h } = rootFrame('X+');
  for (const phi of [0, 50, 140, 260]) {
    const { Rr, Rt } = plates(65, 6, phi, 30);
    const e = judge(Rr, Rt);
    // PIECE 좌표(LEFT) → 디바이스: 회전벡터도 같은 변환
    const c: V3 = add([r[0] * e.cRootDeg, r[1] * e.cRootDeg, 0], [h[0] * e.cTwistDeg, h[1] * e.cTwistDeg, 0]);
    const cd: V3 = [-c[1], c[0], 0];
    const n = Math.hypot(cd[0], cd[1]);
    const fixed = matMul(Rt, rotMat([cd[0] / n, cd[1] / n, 0], n * DEG));
    assert.ok(angleBetweenDeg(matVec(fixed, Z), matVec(Rr, Z)) < 1e-6);
  }
});

test('실제 기록의 수정각 합성 = 실제 어긋남: 예전 표시 1.42° → 2.41°', () => {
  // 현장 기록 한 건: 경첩 0.754, 비틀기 2.287, 표시 θ 1.422, 판정 오차 ±0.598
  const t = Math.hypot(0.754, 2.287);
  assert.ok(Math.abs(t - 2.408) < 0.001);
  assert.ok(t + 0.598 > 3, '새 계산으로는 합격을 확정하지 못함');
});

test('브라켓으로 나올 수 없는 값은 불합격·수정 안내가 아니라 측정 확인', () => {
  const { Rr, Rt } = plates(64.67, 47.6, 70, 0);
  const e = judge(Rr, Rt);
  assert.equal(e.implausible, true);
  assert.deepEqual(e.codes, ['CHECK']);
  assert.equal(e.steps.length, 0);
  assert.equal(e.pass, false);
  assert.ok(e.notes[0].includes('다시 재세요'));
});

test('deviceorientation 각도 ↔ 회전 (0.1° 반올림해도 0.15° 이내)', () => {
  for (const [a, b, g] of [[10, 20, 30], [200, -80, 15], [355, 89.9, -40], [90, 170, 5]]) {
    const R = eulerToMat(a, b, g);
    const e = matToEuler(R).map((x) => Math.round(x * 10) / 10);
    const Q = eulerToMat(e[0], e[1], e[2]);
    const d = matMul(transpose(R), Q);
    assert.ok(Math.acos(Math.min(1, (d[0] + d[4] + d[8] - 1) / 2)) * RAD < 0.15);
  }
  assert.ok(angleBetweenDeg(up(eulerToMat(123, 0, 0)), Z) < 1e-9, '평평하면 상방 = +z');
  assert.ok(up(eulerToMat(0, 90, 0))[1] > 0.999, '세우면 상방 = +y (휴대폰 머리)');
});

/** 시뮬레이터 하니스: skip(t)이 참이면 앱이 멈춰 그 사이 값을 놓친다 */
function carry(opts: { skipMs?: number; ms?: number; yaw?: number; os?: boolean; drift?: number; ox?: number } = {}) {
  Object.assign(simState, {
    faceAX: 64, faceAY: 5, fineAX: 0, fineAY: 0, yawDeg: 0, pieceYawDeg: 0, caseOx: opts.ox ?? 0, caseOy: 0, noiseDeg: 0.08, vibrateUntil: 0, wobbleUntil: 0,
    invertSign: false, gyroBias: [0.04, -0.03, 0.05], gyroNoise: 0.05, gyroRad: false, gyroInvert: false, noGyro: false, noOs: opts.os === false, osYawDrift: opts.drift ?? 0,
  });
  const src = new SimulatorSource(), tr = new HeadingTracker();
  tr.unitLocked = true; tr.status = 'OK'; tr.os.status = 'OK';
  let t = 1000, blockUntil = 0, win: V3[] = [];
  src.onOrientation((R, tt) => { if (tt >= blockUntil) tr.os.update(R, tt); });
  src.onSample((a, tt, w) => {
    if (tt < blockUntil) return;
    const m = Math.hypot(...a); const u: V3 = [a[0] / m, a[1] / m, a[2] / m];
    tr.update(u, m / 9.80665, w, tt); win.push(u); if (win.length > 90) win.shift();
  });
  const run = (ms: number) => { const end = t + ms; while (t < end) { t += 16.7; src.tick(t); } };
  const mean = () => normalize(win.reduce((s, u) => add(s, u), [0, 0, 0] as V3));
  run(3000);
  const a = tr.snapshot(), ua = mean();
  simState.wobbleUntil = t + (opts.ms ?? 20000); simState.pieceYawDeg = opts.yaw ?? 0;
  run(600);
  if (opts.skipMs) blockUntil = t + opts.skipMs;
  run((opts.ms ?? 20000) + 3000);
  return { a, b: tr.snapshot(), ua, ub: mean(), tr };
}
const thetaOf = (r: ReturnType<typeof carry>) => {
  const hd = headingDelta(r.a, r.b, DEFAULT_HEADING_MODEL, DEFAULT_OS_MODEL);
  return { hd, th: angleBetweenDeg(refNormalInTarget(r.ua, r.ub, hd.dPsiDeg), Z) };
};

test('화면이 0.25초 멈춰도 운영체제 자세로 방향이 이어짐 (앱 적분만으로는 틀어짐)', () => {
  const withOs = thetaOf(carry({ skipMs: 250, yaw: 60 }));
  assert.equal(withOs.hd.known, true);
  assert.equal(withOs.hd.src, 'os');
  assert.ok(withOs.th < 0.4, `θ ${withOs.th}`);
  const noOs = thetaOf(carry({ skipMs: 250, yaw: 60, os: false }));
  assert.ok(noOs.hd.known);
  assert.ok(noOs.th > withOs.th);
  // 멈춘 동안의 회전을 모르므로 예상 오차가 실제 오차보다 커야 한다
  const eb = Math.asin(Math.sin(64 * DEG) * Math.sin((noOs.hd.uncDeg * DEG) / 2)) * 2 * RAD;
  assert.ok(noOs.th <= eb + 0.2, `θ ${noOs.th} 예상 ${eb}`);
});

test('화면이 1초 멈추면 앱 적분은 끊기지만 기준을 다시 잴 필요 없음', () => {
  const r = thetaOf(carry({ skipMs: 1000, yaw: -45 }));
  assert.equal(r.hd.known, true);
  assert.equal(r.hd.src, 'os');
  assert.ok(r.th < 0.4, `θ ${r.th}`);
  assert.equal(thetaOf(carry({ skipMs: 1000, yaw: -45, os: false })).hd.known, false);
});

test('화면이 꺼지면 둘 다 끊긴 것으로 봄 (방위 원점이 바뀔 수 있음)', () => {
  const r = carry({ ms: 3000 });
  r.tr.breakChain('HIDDEN');
  assert.equal(headingDelta(r.a, r.tr.snapshot(), DEFAULT_HEADING_MODEL).known, false);
});

test('두 방법이 크게 다르면 오차를 넓혀 틀린 합격을 막음', () => {
  const r = thetaOf(carry({ ms: 30000, drift: 60 })); // 운영체제 방위가 분당 60° 흐르는 불량 상황
  assert.equal(r.hd.mismatch, true);
  assert.ok(r.hd.uncDeg > 15, `${r.hd.uncDeg}`);
});

test('운영체제 자세가 확인 실패(BAD)면 앱 적분으로 대신', () => {
  const s = (o: Partial<HeadingSnap>): HeadingSnap => ({ chain: 'c', yawDeg: 0, turnDeg: 0, accDeg: 0, gyro: 'OK', t: 0, ...o });
  const a = s({ chain: 'o1', src: 'os', gyro: 'BAD', alt: s({}) }), b = s({ chain: 'o1', src: 'os', gyro: 'BAD', yawDeg: 50, alt: s({ yawDeg: 10 }) });
  const d = headingDelta(a, b, DEFAULT_HEADING_MODEL);
  assert.equal(d.known, true); assert.equal(d.src, 'app'); assert.equal(d.dPsiDeg, 10);
  // 기준을 잴 때는 BAD였어도 그 뒤 확인을 통과했으면 이어 씀
  assert.equal(headingDelta(s({ gyro: 'BAD' }), s({ yawDeg: 5 }), DEFAULT_HEADING_MODEL).known, true);
});

test('케이스 돌출부 2° 기울기: 방위까지 보정해야 가파른 면에서 θ ≈ 0', () => {
  const r = carry({ ox: 2, yaw: 120, ms: 8000 });
  const cal = { ox: 2, oy: 0 }, M = offsetMatrix(2, 0);
  const ua = applyCalibration(r.ua, cal), ub = applyCalibration(r.ub, cal);
  const raw = headingDelta(r.a, r.b, DEFAULT_HEADING_MODEL);
  const fix = headingDelta(plateSnap(r.a, r.ua, M), plateSnap(r.b, r.ub, M), DEFAULT_HEADING_MODEL);
  const th = (d: number) => angleBetweenDeg(refNormalInTarget(ua, ub, d), Z);
  assert.ok(th(fix.dPsiDeg) < 0.4, `보정 ${th(fix.dPsiDeg)}`);
  assert.ok(th(raw.dPsiDeg) > 1, `미보정 ${th(raw.dPsiDeg)}`);
});

test('비슷한 블록 번호: E27S ↔ E270S는 확인, 좌·우현과 다른 번호는 통과', () => {
  assert.equal(similarNo('E27S', 'E270S'), true);
  assert.equal(similarNo('E27S', 'E27P'), false);
  assert.equal(similarNo('E27S', 'E28S'), false);
  assert.equal(similarNo('B560P', 'S66P'), false);
});

test('보정된 앱 적분과 새 운영체제 자세가 같은 값이면 추가 확인 없이 믿고, 다르거나 한쪽이 끊기면 믿지 않음', async () => {
  const { app } = await import('../src/ui/state');
  const { DEFAULT_SETTINGS } = await import('../src/db/types');
  const { sourceVerified } = await import('../src/ui/screens/measure');
  app.settings = { ...DEFAULT_SETTINGS, gyroStatus: 'OK', osStatus: 'UNCHECKED' }; // v1.10에서 보정한 휴대폰
  const s = (o: Partial<HeadingSnap>): HeadingSnap => ({ chain: 'c', yawDeg: 0, turnDeg: 0, accDeg: 0, gyro: 'OK', t: 0, ...o });
  const a = s({ chain: 'o', src: 'os', gyro: 'UNCHECKED', alt: s({}) });
  const b = (os: number, ap: Partial<HeadingSnap>) => s({ chain: 'o', src: 'os', gyro: 'UNCHECKED', yawDeg: os, accDeg: 0.3, alt: s({ accDeg: 0.3, ...ap }) });
  const d = (x: HeadingSnap) => headingDelta(a, x, DEFAULT_HEADING_MODEL);
  assert.equal(sourceVerified(d(b(40, { yawDeg: 40.4 }))), true);
  assert.equal(sourceVerified(d(b(40, { yawDeg: 55 }))), false, '두 값이 다름');
  assert.equal(sourceVerified(d(b(40, { yawDeg: 40, chain: 'c2' }))), false, '앱 적분이 끊겨 비교할 수 없음');
  app.settings = { ...DEFAULT_SETTINGS }; // 둘 다 미확인
  assert.equal(sourceVerified(d(b(40, { yawDeg: 40.4 }))), false);
});

test('기준 두 번 놓기: 휴대폰을 조금 돌려 놓아도 면끼리 비교하고, 평균 면을 기준으로 씀 (§27)', async () => {
  const { mergePlacements } = await import('../src/sensor/heading');
  const Rtrue = rotMat([1, 0, 0], 65 * DEG);
  // 같은 면에 ±0.6° 어긋나게, 방향은 0°와 12°로 놓음
  const place = (d: number, phi: number, yaw: number) => matMul(matMul(Rtrue, rotMat([Math.cos(phi), Math.sin(phi), 0], d * DEG)), rotMat(Z, yaw * DEG));
  const snapOf = (R: M3): HeadingSnap => ({ chain: 'c', yawDeg: headingOf(R, up(R)), turnDeg: 0, accDeg: 0, gyro: 'OK', t: 0 });
  for (const phi of [0, 0.8, 2, 4]) {
    const A = place(0.6, phi, 0), B = place(-0.6, phi, 12);
    const a = { u: up(A), snap: snapOf(A) }, b = { u: up(B), snap: snapOf(B) };
    const m = mergePlacements(a, b, headingDelta(a.snap, b.snap, DEFAULT_HEADING_MODEL));
    assert.ok(Math.abs(m.diffDeg - 1.2) < 1e-6, `${m.diffDeg}`);
    // 합친 기준 ↔ 참 면에 놓인 대상: 0°에 가까워야 함
    const T = matMul(Rtrue, rotMat(Z, 77 * DEG));
    const n = refNormalInTarget(m.u, up(T), wrap180(headingOf(T, up(T)) - m.snap!.yawDeg));
    assert.ok(angleBetweenDeg(n, Z) < 1e-3, `φ ${phi}: ${angleBetweenDeg(n, Z)}`);
  }
  // 방향을 모르면 기울기 크기만 비교하고 두 번째 값을 씀
  const m = mergePlacements({ u: up(place(0, 0, 0)) }, { u: up(place(2, 0, 0)) }, { known: false, dPsiDeg: 0, uncDeg: 180 });
  assert.ok(Math.abs(m.diffDeg - 2) < 1e-6);
});

test('화면 숫자: 허용치 바로 위를 3.0°로 보여 합격처럼 보이지 않게 두 자리로', async () => {
  const { simpleTheta } = await import('../src/ui/verdict');
  assert.equal(simpleTheta({ thetaDeg: 3.02, pass: false, tolAngleDeg: 3 } as any), '3.02°');
  assert.equal(simpleTheta({ thetaDeg: 1.42, pass: true, tolAngleDeg: 3 } as any), '1.4°');
  assert.equal(simpleTheta({ thetaDeg: 6.01, pass: false, tolAngleDeg: 3 } as any), '6.0°');
});
