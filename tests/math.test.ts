import { test } from 'node:test';
import assert from 'node:assert/strict';
import { V3, DEG, rotate, rotateByVector, normalize, matVec, rotMat, angleBetweenDeg, add, scale } from '../src/math/vec';
import { computeOffset, applyCalibration, offsetMatrix } from '../src/math/calibration';
import { deviceToPiece, pieceToDevice, ALIGN_CODES } from '../src/math/frames';
import { pieceAngles, rootFrame, decompose, evaluate, alignSensitivityDeg, RootInfo, crossCheckDeg, averagePoints, autoRootLabels } from '../src/math/compare';

const close = (a: number, b: number, tol: number, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a} (tol ${tol})`);

/** 몸체 좌표계 R(열=몸체축의 월드표현)에서 본 연직 상방 */
const upInBody = (R: number[]): V3 => {
  // Rᵀ·ẑ = R의 세 번째 행
  return normalize([R[6], R[7], R[8]]);
};
const rand = (s: number) => (Math.random() * 2 - 1) * s;

test('반전법: 오프셋 복원 (2방향·4방향, 바닥 기울기 무관)', () => {
  for (let k = 0; k < 200; k++) {
    const ox = rand(2), oy = rand(2);
    const M = offsetMatrix(ox, oy);
    // 바닥면 상방 (휴대폰 뒷면 좌표), 기울기 최대 5°
    const uB = normalize([Math.tan(rand(5) * DEG), Math.tan(rand(5) * DEG), 1]);
    const at = (deg: number) => matVec(M, rotate(uB, [0, 0, 1], -deg * DEG));
    const c2 = computeOffset([at(0), at(180)]);
    close(c2.ox, ox, 0.001, 'ox2');
    close(c2.oy, oy, 0.001, 'oy2');
    const c4 = computeOffset([at(0), at(90), at(180), at(270)]);
    close(c4.ox, ox, 0.001, 'ox4');
    close(c4.oy, oy, 0.001, 'oy4');
    assert.ok((c4.residualDeg ?? 1) < 0.001);
    // 보정 후 판독값 = 실제 뒷면 기준 상방
    close(angleBetweenDeg(applyCalibration(at(0), c2), uB), 0, 0.001, 'corrected');
  }
});

test('반전법: 흔들림(위치마다 접촉 달라짐)은 잔차로 드러난다', () => {
  const M = offsetMatrix(1, -0.5);
  const uB = normalize([0.02, -0.01, 1]);
  const rs = [0, 90, 180, 270].map((d, i) => {
    const wobble = i === 1 ? rotMat([1, 0, 0], 0.3 * DEG) : rotMat([1, 0, 0], 0);
    return matVec(wobble, matVec(M, rotate(uB, [0, 0, 1], -d * DEG)));
  });
  const c = computeOffset(rs);
  assert.ok((c.residualDeg ?? 0) > 0.05);
});

test('정렬 코드 4종 변환은 서로 역변환이며 오른손 좌표계를 유지', () => {
  for (const code of ALIGN_CODES) {
    const v: V3 = [0.3, -0.5, 0.8];
    const p = deviceToPiece(v, code);
    const back = pieceToDevice(p, code);
    back.forEach((x, i) => close(x, v[i], 1e-12));
    // 기저 변환 행렬식 = +1
    const ex = deviceToPiece([1, 0, 0], code), ey = deviceToPiece([0, 1, 0], code), ez = deviceToPiece([0, 0, 1], code);
    const det = ex[0] * (ey[1] * ez[2] - ey[2] * ez[1]) - ex[1] * (ey[0] * ez[2] - ey[2] * ez[0]) + ex[2] * (ey[0] * ez[1] - ey[1] * ez[0]);
    close(det, 1, 1e-12, code);
  }
  // TOP: 휴대폰 윗방향(+y)이 normal 부재 쪽(+Y)
  assert.deepEqual(deviceToPiece([0, 1, 0], 'TOP'), [0, 1, 0]);
  // RIGHT: 휴대폰 오른쪽(+x)이 normal 부재 쪽(+Y)
  const r = deviceToPiece([1, 0, 0], 'RIGHT');
  close(r[1], 1, 1e-12);
});

test('부호 규약: +X 둘레 δ 과회전 → ΔX = +δ, 수정 c_r = −δ (r=X, h=Y)', () => {
  const Rref = rotMat(normalize([0.4, 0.2, 0.1]), 0.3);
  const delta = 0.4 * DEG;
  const Rt = mul(Rref, rotMat([1, 0, 0], delta));
  const uRef = upInBody(Rref), uTgt = upInBody(Rt);
  const A = pieceAngles(uRef), B = pieceAngles(uTgt);
  close(B.aX - A.aX, 0.4, 0.01, 'ΔX');
  const { r, h } = rootFrame('Y-');
  assert.deepEqual(r.map(Math.round), [1, 0, 0]);
  assert.deepEqual(h, [0, 1, 0]);
  const d = decompose(uRef, uTgt, r, h);
  close(d.cRootDeg, -0.4, 0.002, 'c_r');
  close(d.cTwistDeg, 0, 0.002, 'c_h');
});

test('임의 루트 방향·자세에서 합성 회전 복원', () => {
  for (let k = 0; k < 300; k++) {
    const Rref = rotMat(normalize([rand(1), rand(1), rand(1)]), rand(0.8));
    const edge = (['Y+', 'Y-', 'X+', 'X-', 'CUSTOM'] as const)[k % 5];
    const { r, h } = rootFrame(edge, rand(180));
    const cr = rand(1.5) * DEG, ch = rand(1.5) * DEG;
    const exc = add(scale(r, cr), scale(h, ch)); // 대상의 과회전 (몸체좌표)
    const Rt = mul(Rref, rotMat(normalize(exc), Math.hypot(cr, ch)));
    const d = decompose(upInBody(Rref), upInBody(Rt), r, h);
    if (d.unobservable) continue; // 관측 불가 자세는 별도 테스트
    close(d.cRootDeg, -cr / DEG, 0.005, `c_r k=${k}`);
    close(d.cTwistDeg, -ch / DEG, 0.005, `c_h k=${k}`);
  }
});

test('관측성: 바닥 외판 위 수직 판(h 연직)은 비틀기 성분 관측 불가', () => {
  // PIECE: Z(법선)=월드 -Y(수평), Y(=h, 루트 Y-)=월드 +Z(연직)
  const R = rotMat([1, 0, 0], Math.PI / 2);
  const uRef = upInBody(R);
  const { r, h } = rootFrame('Y-');
  const Rt = mul(R, rotMat(h, 0.5 * DEG)); // 비틀기만 0.5°
  const d = decompose(uRef, upInBody(Rt), r, h);
  assert.ok(d.unobservable, 'unobservable flagged');
  assert.equal(d.unobservable!.kind, 'TWIST');
  // 경첩 성분은 정상 판정
  const Rt2 = mul(R, rotMat(r, 0.5 * DEG));
  const d2 = decompose(uRef, upInBody(Rt2), r, h);
  close(d2.cRootDeg, -0.5, 0.005);
});

test('관측성: α → 90°에서 σ_min 급감', () => {
  const { r, h } = rootFrame('X-');
  const s = (alphaDeg: number) => {
    const R = rotMat([0, 1, 0], alphaDeg * DEG);
    return decompose(upInBody(R), upInBody(R), r, h).sigmaMin;
  };
  assert.ok(s(10) > 0.9);
  assert.ok(s(89) < 0.05);
});

const baseRoot: RootInfo = {
  edge: 'Y-', lengthMm: 400, heightMm: 300, gammaDeg: 90, tolMarkMm: 2, tolGapMm: 2,
  labelPlus: '선수쪽', labelMinus: '선미쪽',
};
const flatRef = (): V3 => [0, 0, 1];

function tgtWith(cr: number, ch: number, root = baseRoot, base: number[] = rotMat([1, 0, 0], 0)): { uRef: V3; uTgt: V3 } {
  const { r, h } = rootFrame(root.edge);
  const exc = add(scale(r, cr * DEG), scale(h, ch * DEG));
  const n = Math.hypot(cr, ch);
  const Rt = n > 0 ? mul(base, rotMat(normalize(exc), n * DEG)) : base;
  return { uRef: upInBody(base), uTgt: upInBody(Rt) };
}

test('분류: PASS / MANUAL / REMARK / TRIM 경계', () => {
  // 약간 기울어진 기준 (α=20°)
  const base = rotMat([1, 0.3, 0], 20 * DEG);
  const common = { normalLengthMm: 1000, tolAngleDeg: 0.3, tolTipMm: 5, sigmaThr: 0.26 };
  // PASS
  let { uRef, uTgt } = tgtWith(0.1, 0.05, baseRoot, base);
  let e = evaluate({ ...common, uRef, uTgt, root: baseRoot });
  assert.deepEqual(e.codes, ['PASS']);
  // MANUAL: 경첩 위주
  ({ uRef, uTgt } = tgtWith(0.6, 0.1, baseRoot, base));
  e = evaluate({ ...common, uRef, uTgt, root: baseRoot });
  assert.deepEqual(e.codes, ['MANUAL']);
  // REMARK: 비틀기 0.5° → Δs=400·tan0.5°=3.49mm > 2
  ({ uRef, uTgt } = tgtWith(0.0, 0.5, baseRoot, base));
  e = evaluate({ ...common, uRef, uTgt, root: baseRoot });
  assert.deepEqual(e.codes, ['REMARK']);
  // TRIM + REMARK : γ=45°, 비틀기 0.8° → Δs=5.58, s_t=s_n=3.95
  const r45 = { ...baseRoot, gammaDeg: 45 };
  ({ uRef, uTgt } = tgtWith(0.0, 0.8, r45, base));
  e = evaluate({ ...common, uRef, uTgt, root: r45 });
  assert.deepEqual(e.codes, ['REMARK', 'TRIM']);
  // TRIM만: γ=20°, tolMark 넉넉
  const r20 = { ...baseRoot, gammaDeg: 20, tolMarkMm: 5 };
  ({ uRef, uTgt } = tgtWith(0.0, 0.6, r20, base));
  e = evaluate({ ...common, uRef, uTgt, root: r20 });
  assert.deepEqual(e.codes, ['TRIM']);
});

test('가이드 문장 방향: c_r, c_h 부호 4조합', () => {
  const base = rotMat([1, 0, 0], 10 * DEG);
  const common = { normalLengthMm: 1000, tolAngleDeg: 0.05, tolTipMm: 0.5, sigmaThr: 0.26 };
  const root = { ...baseRoot, tolMarkMm: 50 };
  const cases: [number, number, string, string][] = [
    // 과회전(대상) → 수정은 반대 부호
    [0.5, 0.5, '돌출 반대쪽', '돌출된 쪽'], // c_r=-0.5 → 반대쪽 ; c_h=-0.5 → +r끝 돌출 쪽
    [-0.5, 0.5, '돌출된 쪽', '돌출된 쪽'],
    [0.5, -0.5, '돌출 반대쪽', '돌출 반대쪽'],
    [-0.5, -0.5, '돌출된 쪽', '돌출 반대쪽'],
  ];
  for (const [er, eh, hingeDir, twistDir] of cases) {
    const { uRef, uTgt } = tgtWith(er, eh, root, base);
    const e = evaluate({ ...common, uRef, uTgt, root });
    const hs = e.steps.find((s) => s.kind === 'HINGE')!;
    const ts = e.steps.find((s) => s.kind === 'TWIST')!;
    assert.ok(hs.text.includes(hingeDir), `${er},${eh}: ${hs.text}`);
    assert.ok(ts.text.includes(twistDir), `${er},${eh}: ${ts.text}`);
    assert.ok(ts.text.startsWith('선미쪽 루트 끝은 고정하고, 선수쪽 루트 끝을'));
  }
});

test('물리 검증: 경첩 c_r>0 이면 판 상단이 +n 으로, 비틀기 c_h>0 이면 +r 끝이 −n 으로', () => {
  const { r, h } = rootFrame('X+');
  const top = scale(h, 300);
  const moved = rotateByVector(top, scale(r, 0.01));
  assert.ok(moved[2] > 0);
  const end = scale(r, 200);
  const moved2 = rotateByVector(end, scale(h, 0.01));
  assert.ok(moved2[2] < 0);
});

test('현장 부호 검증 시나리오: 루트 반대쪽 변 밑 1 mm 심 → "돌출 반대쪽으로 약 1.0 mm"', () => {
  // 평판을 눕혀(Z 연직) 기준 측정, 루트 = Y- 변, 판 폭 H = 200, 심 1mm 를 +Y 끝에
  const H = 200;
  const lift = Math.atan2(1, H); // +Y 끝이 +Z 로 1mm 올라감 = +X 둘레 회전
  const uRef = flatRef();
  const uTgt = upInBody(rotMat([1, 0, 0], lift));
  const root = { ...baseRoot, heightMm: H, tolMarkMm: 99 };
  const e = evaluate({ uRef, uTgt, normalLengthMm: 100, tolAngleDeg: 0.01, tolTipMm: 0.01, sigmaThr: 0.26, root });
  const hs = e.steps.find((s) => s.kind === 'HINGE')!;
  assert.ok(hs.text.includes('돌출 반대쪽으로 1.0 mm'), hs.text);
});

test('민감도·교차검증·다점 평균', () => {
  close(alignSensitivityDeg(0), 0, 1e-12);
  close(alignSensitivityDeg(90), 1, 1e-6);
  close(alignSensitivityDeg(30), 0.5, 1e-3);
  close(crossCheckDeg(1000, 1010, 2000), Math.atan2(10, 2000) / DEG, 1e-9);
  const { mean, spreadDeg } = averagePoints([[0, 0, 1], normalize([0.001, 0, 1])]);
  close(spreadDeg, Math.atan(0.001) / DEG, 1e-6);
  close(mean[0], Math.sin(Math.atan(0.001) / 2), 1e-6);
});

test('큰 각도(>3°) 반복 모드 플래그와 θ 정확값', () => {
  const { uRef, uTgt } = tgtWith(4, 0, baseRoot, rotMat([1, 0, 0], 0));
  const e = evaluate({ uRef, uTgt, normalLengthMm: 1000, tolAngleDeg: 0.3, tolTipMm: 5, sigmaThr: 0.26, root: { ...baseRoot, tolMarkMm: 99 } });
  assert.ok(e.large);
  close(e.thetaDeg, 4, 1e-6);
  close(e.cRootDeg, -4, 0.01);
});

function mul(a: number[], b: number[]): any {
  const r = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
}

test('각도 전용 모드: 치수 없이 θ 판정, ADJUST 코드, 문장은 각도로', () => {
  const root = { edge: 'Y-' as const, labelPlus: '오른쪽', labelMinus: '왼쪽' };
  const base = rotMat([1, 0, 0], 15 * DEG);
  const { uRef, uTgt } = tgtWith(0.6, -0.4, { ...baseRoot, ...root } as any, base);
  const e = evaluate({ uRef, uTgt, tolAngleDeg: 0.3, sigmaThr: 0.26, root });
  assert.deepEqual(e.codes, ['ADJUST']);
  assert.equal(e.tipMm, undefined);
  assert.equal(e.plateTopMm, undefined);
  const hs = e.steps.find((s) => s.kind === 'HINGE')!;
  const ts = e.steps.find((s) => s.kind === 'TWIST')!;
  assert.ok(/돌출 반대쪽으로 0\.6\d°/.test(hs.text), hs.text);
  assert.ok(ts.text.startsWith('왼쪽 루트 끝은 고정하고, 오른쪽 루트 끝을 normal 부재 돌출 반대쪽으로 0.4'), ts.text);
  assert.ok(ts.text.endsWith('° 돌리세요'), ts.text);
  close(hs.mainDeg, 0.6, 0.01);
  const ok = evaluate({ uRef, uTgt: uRef, tolAngleDeg: 0.3, sigmaThr: 0.26, root });
  assert.deepEqual(ok.codes, ['PASS']);
});

test('루트 끝 이름 자동: 윗변 밀착 + 루트=휴대폰 쪽 변이면 +r 끝 = 오른쪽, 부재 너머 변이면 왼쪽', () => {
  assert.deepEqual(autoRootLabels('TOP', 'Y-'), { labelPlus: '오른쪽', labelMinus: '왼쪽' });
  assert.deepEqual(autoRootLabels('TOP', 'Y+'), { labelPlus: '왼쪽', labelMinus: '오른쪽' });
  assert.deepEqual(autoRootLabels('BOTTOM', 'Y-'), { labelPlus: '왼쪽', labelMinus: '오른쪽' });
  const l = autoRootLabels('TOP', 'X+'); // r = +Y → 휴대폰 윗변 쪽
  assert.equal(l.labelPlus, '휴대폰 윗변 쪽');
});

test('현장 용어(타워 브라켓): 올리세요/내리세요 문장과 을/를', () => {
  const terms = { top: '수직판 쪽 끝', up: '위로', down: '아래로', upVerb: '올리세요', downVerb: '내리세요', hingeLead: '수평판의 ', twistLead: '수평판 ', note: '루트 확인' };
  const root = { edge: 'Y-' as const, labelPlus: '오른쪽', labelMinus: '왼쪽' };
  const base = rotMat([1, 0, 0], 10 * DEG);
  const { uRef, uTgt } = tgtWith(0.6, -0.4, { ...baseRoot, ...root } as any, base);
  const e = evaluate({ uRef, uTgt, tolAngleDeg: 0.3, sigmaThr: 0.26, root, terms });
  const hs = e.steps.find((s) => s.kind === 'HINGE')!;
  const ts = e.steps.find((s) => s.kind === 'TWIST')!;
  // 과회전 +0.6 → 수정 −0.6 → 수직판 쪽 끝을 내림 / 비틀기 과회전 −0.4 → 수정 +0.4 → +r 끝이 −n = 내림
  assert.ok(/^수평판의 수직판 쪽 끝을 0\.6\d° 내리세요$/.test(hs.text), hs.text);
  assert.ok(/^수평판 (왼쪽 끝은 그대로 두고, 오른쪽|오른쪽 끝은 그대로 두고, 왼쪽) 끝을 0\.4\d° 내리세요$/.test(ts.text), ts.text);
  assert.ok(e.notes.includes('루트 확인'));
});

test('타워 브라켓 표준(윗변 밀착, 루트 Y+): 바깥쪽 끝이 올라간 대상 → "바깥쪽 끝을 내리세요"', () => {
  const terms = { top: '바깥쪽 끝', up: '위로', down: '아래로', upVerb: '올리세요', downVerb: '내리세요', hingeLead: '수평판 ', twistLead: '수평판 ' };
  const root = { edge: 'Y+' as const, ...autoRootLabels('TOP', 'Y+') };
  // 수평판을 눕혀 둔 기준, 대상은 바깥쪽 끝(−Y 쪽)이 0.5° 올라감 = −X 둘레 회전 (−Y → +Z)
  const uRef: V3 = [0, 0, 1];
  const uTgt = upInBody(rotMat([-1, 0, 0], 0.5 * DEG));
  const e = evaluate({ uRef, uTgt, tolAngleDeg: 0.3, sigmaThr: 0.26, root, terms });
  const hs = e.steps.find((s) => s.kind === 'HINGE')!;
  assert.ok(/^수평판 바깥쪽 끝을 0\.50° 내리세요$/.test(hs.text), hs.text);
  // 휴대폰 오른쪽(+X) 끝이 0.4° 올라간 대상 → 오른쪽 끝을 내리세요 (왼쪽 고정)
  const uT2 = upInBody(rotMat([0, -1, 0], 0.4 * DEG)); // +X → +Z
  const e2 = evaluate({ uRef, uTgt: uT2, tolAngleDeg: 0.3, sigmaThr: 0.26, root, terms });
  const ts = e2.steps.find((s) => s.kind === 'TWIST')!;
  assert.equal(ts.text, '수평판 왼쪽 끝은 그대로 두고, 오른쪽 끝을 0.40° 내리세요');
  // 반대로 왼쪽(−X) 끝이 올라간 대상 → 오른쪽 고정, 왼쪽 끝을 내리세요
  const uT3 = upInBody(rotMat([0, 1, 0], 0.4 * DEG)); // −X → +Z
  const e3 = evaluate({ uRef, uTgt: uT3, tolAngleDeg: 0.3, sigmaThr: 0.26, root, terms });
  assert.equal(e3.steps.find((s) => s.kind === 'TWIST')!.text, '수평판 오른쪽 끝은 그대로 두고, 왼쪽 끝을 0.40° 내리세요');
});
