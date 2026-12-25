// 기준-대상 비교, 루트선 기준 수정량 분해, 관측성 검사, 판정 분류, 가이드 문장 생성
//
// 부호 규약 (프롬프트 §1.4, §1.5):
//   u      : PIECE 좌표계에서 본 연직 상방 단위벡터 (보정 적용 후)
//   aX     = atan2(uy, uz)    aY = atan2(-ux, uz)    α = arccos(uz)
//   대상이 기준 대비 +X 둘레로 δ 과회전 → aX_tgt − aX_ref = +δ
//   몸체에 회전벡터 c(몸체좌표)를 주면 판독값 u' ≈ u − c × u
//   c = c_r·r + c_h·h,  A = [r×u, h×u],  A·[c_r,c_h]ᵀ = u_tgt − u_ref
//   r × h = n(+Z),  h = 루트에서 판 상단 방향
import {
  V3, DEG, RAD, cross, dot, sub, normalize, angleBetweenDeg, rotateByVector, add, scale, clamp,
} from './vec';

export type RootEdge = 'Y+' | 'Y-' | 'X+' | 'X-' | 'CUSTOM';

export interface PieceAngles {
  aX: number; // deg
  aY: number; // deg
  alpha: number; // deg, 면 기울기
}

export function pieceAngles(u: V3): PieceAngles {
  const n = normalize(u);
  return {
    aX: Math.atan2(n[1], n[2]) * RAD,
    aY: Math.atan2(-n[0], n[2]) * RAD,
    alpha: Math.acos(clamp(n[2], -1, 1)) * RAD,
  };
}

/** 정렬 오차 δψ[deg]가 만드는 평행도 오차 [deg] */
export function alignSensitivityDeg(alphaDeg: number, deltaPsiDeg = 1): number {
  return 2 * Math.asin(Math.sin(alphaDeg * DEG) * Math.sin((deltaPsiDeg * DEG) / 2)) * RAD;
}

/** 루트선 좌표 (r, h) — PIECE 좌표 안 */
export function rootFrame(edge: RootEdge, customHAngleDeg = 90): { r: V3; h: V3 } {
  let h: V3;
  switch (edge) {
    case 'Y-': h = [0, 1, 0]; break; // 루트가 -Y쪽 변 → 판 상단은 +Y 방향
    case 'Y+': h = [0, -1, 0]; break;
    case 'X-': h = [1, 0, 0]; break;
    case 'X+': h = [-1, 0, 0]; break;
    case 'CUSTOM': {
      const a = customHAngleDeg * DEG; // h 방향을 +X에서 반시계로 잰 각
      h = [Math.cos(a), Math.sin(a), 0];
      break;
    }
  }
  const r = cross(h, [0, 0, 1]); // r × h = Z 가 되도록
  return { r: normalize(r), h };
}

export interface Decomposition {
  cRootDeg: number; // 경첩(루트선 축) 수정 회전 [deg]
  cTwistDeg: number; // 비틀기(h 축) 수정 회전 [deg]
  sigmaMax: number;
  sigmaMin: number;
  unobservable?: { dir: [number, number]; kind: 'HINGE' | 'TWIST' | 'MIXED' };
  iterations: number;
}

/** 2x2 대칭행렬 고유분해 */
function eigSym2(a: number, b: number, d: number): { l1: number; l2: number; v1: [number, number]; v2: [number, number] } {
  const tr = a + d;
  const det = a * d - b * b;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc;
  const l2 = tr / 2 - disc;
  let v1: [number, number];
  if (Math.abs(b) > 1e-14) v1 = [l1 - d, b];
  else v1 = a >= d ? [1, 0] : [0, 1];
  const n1 = Math.hypot(v1[0], v1[1]);
  v1 = [v1[0] / n1, v1[1] / n1];
  const v2: [number, number] = [-v1[1], v1[0]];
  return { l1, l2: Math.max(0, l2), v1, v2 };
}

/**
 * 대상 판독값을 기준 판독값으로 보내는 수정 회전을 r, h 성분으로 분해 (가우스-뉴턴 반복).
 * sigmaThr 미만의 특이값 방향은 관측 불가로 보고 0으로 둔다(절단 의사역행렬).
 */
export function decompose(uRef: V3, uTgt: V3, r: V3, h: V3, sigmaThr = 0.26, maxIter = 4): Decomposition {
  const ref = normalize(uRef);
  let cur = normalize(uTgt);
  let cr = 0;
  let ch = 0;
  let sMax = 0;
  let sMin = 0;
  let unobs: Decomposition['unobservable'];
  let it = 0;
  for (it = 0; it < maxIter; it++) {
    const a1 = cross(r, cur);
    const a2 = cross(h, cur);
    const e = sub(cur, ref);
    const g11 = dot(a1, a1), g12 = dot(a1, a2), g22 = dot(a2, a2);
    const b1 = dot(a1, e), b2 = dot(a2, e);
    const { l1, l2, v1, v2 } = eigSym2(g11, g12, g22);
    sMax = Math.sqrt(l1);
    sMin = Math.sqrt(l2);
    let x: [number, number];
    if (sMin < sigmaThr) {
      // 관측 가능한 방향(v1)만 사용
      const k = l1 > 1e-18 ? (v1[0] * b1 + v1[1] * b2) / l1 : 0;
      x = [k * v1[0], k * v1[1]];
      const kind = Math.abs(v2[0]) > 0.85 ? 'HINGE' : Math.abs(v2[1]) > 0.85 ? 'TWIST' : 'MIXED';
      unobs = { dir: v2, kind };
    } else {
      const det = g11 * g22 - g12 * g12;
      x = [(g22 * b1 - g12 * b2) / det, (-g12 * b1 + g11 * b2) / det];
      unobs = undefined;
    }
    cr += x[0];
    ch += x[1];
    // 몸체 회전 적용: u' = Rot(c)ᵀ u  (회전벡터 c 의 역회전)
    const c = add(scale(r, x[0]), scale(h, x[1]));
    cur = normalize(rotateByVector(cur, scale(c, -1)));
    if (Math.hypot(x[0], x[1]) < 1e-12) { it++; break; }
  }
  return { cRootDeg: cr * RAD, cTwistDeg: ch * RAD, sigmaMax: sMax, sigmaMin: sMin, unobservable: unobs, iterations: it };
}

// ───────────────────────── 판정 ─────────────────────────

export type ResultCode = 'PASS' | 'ADJUST' | 'MANUAL' | 'REMARK' | 'TRIM' | 'UNOBS' | 'UNDET' | 'CHECK';

/**
 * 루트선 정보. 치수(lengthMm 등)는 선택:
 *  - 치수 없음(기본): 각도·방향만 안내, 판정은 θ만 (ADJUST)
 *  - 치수 있음: mm 환산과 MANUAL/REMARK/TRIM 분류
 */
export interface RootInfo {
  edge: RootEdge;
  customHAngleDeg?: number;
  labelPlus: string; // +r 끝 이름
  labelMinus: string; // −r 끝 이름
  lengthMm?: number; // L_root
  heightMm?: number; // H
  gammaDeg?: number; // 루트-외판 취부각 (기본 90)
  radiusMm?: number; // R⊥
  sagittaMm?: number; // e
  tolMarkMm?: number;
  tolGapMm?: number;
}

export interface EvalInput {
  uRef: V3; // PIECE 좌표, 보정 후
  uTgt: V3;
  tolAngleDeg: number;
  root: RootInfo;
  sigmaThr: number;
  normalLengthMm?: number; // L (있으면 끝단 변위 판정)
  terms?: GuideTerms; // 현장 구조 용어 (없으면 일반 용어)
  tolTipMm?: number;
  largeAngleDeg?: number; // 기본 3°
  /**
   * 기준·대상 측정 사이 휴대폰 방위 정보 (§16).
   * known: uRef가 이미 대상과 같은 방위로 맞춰져 있음, uncDeg = 그 방위의 불확실성.
   * !known: 방위를 모름 → 기울기 크기만으로 범위 판정. 생략 시 방위가 정확히 같다고 본다(구 동작).
   */
  heading?: { known: boolean; uncDeg: number };
  /**
   * 대상 판(PIECE 좌표)에서 본 기준면 법선 (§26). 방위를 알 때만.
   * 있으면 θ = 두 면의 실제 각도, 수정각 = 그 법선으로 보내는 회전을 루트·판 방향으로 나눈 값.
   * 없으면 중력 방향만 비교한다 (가파른 면에서 θ가 작게 나오는 옛 방식, 방위를 모를 때).
   */
  refNormal?: V3;
  /** 확실히 이보다 크면 브라켓이 아니라 측정이 잘못된 것으로 본다 → 다시 재기 안내 (§26) */
  implausibleDeg?: number;
  /**
   * 수정 안내를 모서리 이동량(mm)으로 (§20, 브라켓 타입).
   * 앞뒤 = 깊이 × tan(앞뒤 각), 좌우 = 루트 방향 길이 × tan(좌우 각). 판정 분류는 바꾸지 않는다.
   */
  guideMm?: { depthMm: number; rootLenMm: number; stepMm?: number };
}

/** mm 안내 값: stepMm 단위로 반올림, 반 단위 미만은 '1 mm 미만' */
export function mmText(x: number, stepMm = 1): string {
  if (x < stepMm / 2) return `${stepMm} mm 미만`;
  const v = Math.round(x / stepMm) * stepMm;
  return `${stepMm < 1 ? v.toFixed(1) : String(Math.round(v))} mm`;
}

/** 현장 구조에 맞춘 안내 용어. verbs가 있으면 '…을 0.50° 올리세요/내리세요' 문장 */
export interface GuideTerms {
  top: string; // 판 상단(루트 반대쪽 끝)의 현장 이름
  up: string; // +n 방향 이름 (3D 라벨용)
  down: string;
  upVerb?: string; // 예: '올리세요'
  downVerb?: string; // 예: '내리세요'
  hingeLead?: string; // 경첩 문장 앞머리 (예: '수평판의 ')
  twistLead?: string; // 비틀기 문장 앞머리 (예: '수평판 ')
  hingeTitle?: string;
  twistTitle?: string;
  hingeShort?: string;
  twistShort?: string;
  note?: string; // 불합격 시 한 번 보여 줄 현장 주의
}
export const DEFAULT_TERMS: GuideTerms = { top: '판 상단', up: 'normal 부재가 돌출된 쪽으로', down: 'normal 부재 돌출 반대쪽으로' };
/** 받침에 따라 을/를 */
export function eul(word: string): string {
  const c = word.charCodeAt(word.length - 1);
  if (c < 0xac00 || c > 0xd7a3) return word + '을(를)';
  return word + ((c - 0xac00) % 28 ? '을' : '를');
}

export interface GuideStep {
  kind: 'HINGE' | 'TWIST';
  angleDeg: number; // 부호 있는 수정 회전
  mainDeg: number; // |수정각|
  mainMm?: number; // 치수가 있을 때만
  title: string;
  short: string;
  text: string;
  details: string[];
}

export interface EvalResult {
  thetaDeg: number;
  dXdeg: number;
  dYdeg: number;
  tipMm?: number;
  alphaRefDeg: number;
  alphaTgtDeg: number;
  sens1degDeg: number;
  rootBoundDeg?: number;
  cRootDeg: number;
  cTwistDeg: number;
  sigmaMin: number;
  unobservable?: Decomposition['unobservable'];
  plateTopMm?: number;
  hingeTipMm?: number;
  twistShiftMm?: number;
  markShiftMm?: number;
  gapMm?: number;
  sagShiftMm?: number;
  equivPosMm?: number;
  codes: ResultCode[];
  pass: boolean;
  /** 방위 불확실성 때문에 합격도 불합격도 확정할 수 없음 */
  undetermined?: boolean;
  headingKnown?: boolean;
  errBoundDeg?: number; // 방위 불확실성이 만드는 θ 오차 한계
  thetaLoDeg?: number; // 참 θ 범위
  thetaHiDeg?: number;
  implausible?: boolean; // 브라켓으로 나올 수 없는 값 (측정 확인 필요)
  large: boolean;
  steps: GuideStep[];
  notes: string[];
}

const fmt = (x: number, d = 1) => (Math.abs(x) < 0.5 * Math.pow(10, -d) ? 0 : x).toFixed(d);
const has = (x: number | undefined): x is number => typeof x === 'number' && isFinite(x) && x > 0;

export function evaluate(inp: EvalInput): EvalResult {
  const uRef = normalize(inp.uRef);
  const uTgt = normalize(inp.uTgt);
  const A = pieceAngles(uRef);
  const B = pieceAngles(uTgt);
  const N = inp.refNormal && (inp.heading?.known ?? true) ? normalize(inp.refNormal) : undefined;
  const Zn: V3 = [0, 0, 1];
  // 대상 법선(ẑ)을 기준 법선(N)으로 보내는 몸체 회전벡터 [rad] — 판 안의 축만 가지므로 루트·판 방향으로 정확히 나뉜다
  let corr: V3 | undefined;
  if (N) {
    const ax = cross(Zn, N);
    const s = Math.hypot(ax[0], ax[1], ax[2]);
    const ang = Math.atan2(s, N[2]);
    corr = s < 1e-12 ? (N[2] > 0 ? [0, 0, 0] : [Math.PI, 0, 0]) : scale(ax, ang / s);
  }
  const thetaDeg = N ? angleBetweenDeg(N, Zn) : angleBetweenDeg(uRef, uTgt);
  const dXdeg = corr ? -corr[0] * RAD : B.aX - A.aX;
  const dYdeg = corr ? -corr[1] * RAD : B.aY - A.aY;
  const L = inp.normalLengthMm;
  const tipMm = has(L) ? L * Math.tan(thetaDeg * DEG) : undefined;
  const large = Math.max(Math.abs(dXdeg), Math.abs(dYdeg)) > (inp.largeAngleDeg ?? 3);

  const R = inp.root;
  const { r, h } = rootFrame(R.edge, R.customHAngleDeg);
  const dec = decompose(uRef, uTgt, r, h, inp.sigmaThr);
  if (corr) Object.assign(dec, { cRootDeg: dot(corr, r) * RAD, cTwistDeg: dot(corr, h) * RAD, unobservable: undefined });
  const cr = dec.cRootDeg * DEG;
  const chh = dec.cTwistDeg * DEG;
  const dims = has(R.lengthMm) && has(R.heightMm);
  const GM = inp.guideMm;
  const plateTopMm = dims ? R.heightMm! * Math.tan(Math.abs(cr)) : GM ? GM.depthMm * Math.tan(Math.abs(cr)) : undefined;
  const hingeTipMm = has(L) ? L * Math.tan(Math.abs(cr)) : undefined;
  const twistShiftMm = dims ? R.lengthMm! * Math.tan(Math.abs(chh)) : GM ? GM.rootLenMm * Math.tan(Math.abs(chh)) : undefined;
  const g = (R.gammaDeg ?? 90) * DEG;
  // 마킹선 이탈·루트 갭은 루트 치수를 입력했을 때만 (타입 mm 안내는 표시만 바꿈)
  const markShiftMm = dims && twistShiftMm !== undefined ? twistShiftMm * Math.sin(g) : undefined;
  const gapMm = dims && twistShiftMm !== undefined ? twistShiftMm * Math.abs(Math.cos(g)) : undefined;
  const mmFmt = (x: number) => (GM && !dims ? mmText(x, GM.stepMm ?? 1) : `${fmt(x)} mm`);
  const sagShiftMm = has(R.sagittaMm) ? R.sagittaMm * Math.tan(Math.abs(cr)) : undefined;
  const equivPosMm = has(R.radiusMm) ? R.radiusMm * Math.abs(cr) : undefined;

  // 방위 불확실성 → 참 θ 범위 [lo, hi]
  const H = inp.heading ?? { known: true, uncDeg: 0 };
  let thetaLo: number, thetaHi: number, errBound: number;
  if (H.known) {
    errBound = alignSensitivityDeg(A.alpha, Math.min(180, H.uncDeg));
    thetaLo = Math.max(0, thetaDeg - errBound);
    thetaHi = thetaDeg + errBound;
  } else {
    // 방위를 모르면: 두 법선의 연직 기울기 α_r, α_t 만 안다 → θ ∈ [|α_t−α_r|, α_t+α_r]
    thetaLo = Math.abs(B.alpha - A.alpha);
    thetaHi = B.alpha + A.alpha;
    errBound = A.alpha;
  }
  const tipOf = (deg: number) => (has(L) ? L * Math.tan(deg * DEG) : undefined);
  const tipOk = (deg: number) => { const t = tipOf(deg); return t === undefined || inp.tolTipMm === undefined || t <= inp.tolTipMm; };
  const pass = thetaHi <= inp.tolAngleDeg && tipOk(thetaHi);
  const implausible = inp.implausibleDeg !== undefined && thetaLo > inp.implausibleDeg;
  const surelyFail = !implausible && (thetaLo > inp.tolAngleDeg || !tipOk(thetaLo));
  const undetermined = !pass && !surelyFail;
  const codes: ResultCode[] = [];
  if (pass) codes.push('PASS');
  else if (implausible) codes.push('CHECK');
  else if (undetermined) codes.push('UNDET');
  else if (dims && markShiftMm !== undefined && gapMm !== undefined) {
    const remark = markShiftMm > (R.tolMarkMm ?? Infinity);
    const trim = gapMm > (R.tolGapMm ?? Infinity);
    if (remark) codes.push('REMARK');
    if (trim) codes.push('TRIM');
    if (!remark && !trim) codes.push('MANUAL');
  } else codes.push('ADJUST');
  if (dec.unobservable) codes.push('UNOBS');

  const sens1degDeg = alignSensitivityDeg(B.alpha, 1);
  const rootBoundDeg = has(R.lengthMm) && has(R.tolGapMm) ? Math.sin(B.alpha * DEG) * (R.tolGapMm / R.lengthMm) * RAD : undefined;

  // ── 가이드 문장 ──
  const TM = inp.terms ?? DEFAULT_TERMS;
  const steps: GuideStep[] = [];
  // 허용치의 1/4보다 작은 성분은 안내하지 않음 (현장 혼선 방지)
  const minStep = Math.max(0.01, 0.25 * inp.tolAngleDeg);
  if (!pass && H.known && !implausible) {
    if (Math.abs(dec.cRootDeg) >= minStep) {
      const toProtrude = dec.cRootDeg > 0; // c_r>0 → 판 상단이 +n(돌출 쪽)으로
      const dir = toProtrude ? TM.up : TM.down;
      const amount = plateTopMm !== undefined ? mmFmt(plateTopMm) : `${fmt(Math.abs(dec.cRootDeg), 2)}°`;
      const details = [`회전축: 루트선 · 수정각 ${fmt(Math.abs(dec.cRootDeg), 2)}°`];
      if (hingeTipMm !== undefined) details.push(`normal 부재 끝단 약 ${fmt(hingeTipMm)} mm 이동`);
      if (sagShiftMm !== undefined) details.push(`루트 곡선 새그에 의한 부수 이탈 ${fmt(sagShiftMm, 2)} mm`);
      if (equivPosMm !== undefined)
        details.push(`이 취부각 오차는 마킹선 직각 방향 위치 오차 약 ${fmt(equivPosMm)} mm로도 설명됩니다 — 마킹선 위치부터 확인`);
      steps.push({
        kind: 'HINGE', angleDeg: dec.cRootDeg, mainDeg: Math.abs(dec.cRootDeg), mainMm: plateTopMm,
        title: TM.hingeTitle ?? '판 기울이기 · 루트선을 축으로',
        short: TM.hingeShort ?? '판 기울이기',
        text: TM.upVerb
          ? TM.hingeLead !== undefined
            ? `${TM.hingeLead}${eul(TM.top)} ${amount} ${toProtrude ? TM.upVerb : TM.downVerb}`
            : `루트는 그대로 두고, ${eul(TM.top)} ${amount} ${toProtrude ? TM.upVerb : TM.downVerb}`
          : `루트는 그대로 두고, ${eul(TM.top)} ${dir} ${amount} 기울이세요`,
        details,
      });
    }
    if (Math.abs(dec.cTwistDeg) >= minStep) {
      // c_h>0 → +r 끝이 −n(돌출 반대쪽)으로
      const plusUp = dec.cTwistDeg < 0; // c_h>0 → +r 끝이 −n
      const dir = plusUp ? TM.up : TM.down;
      const amount = TM.upVerb
        ? `${twistShiftMm !== undefined ? mmFmt(twistShiftMm) : `${fmt(Math.abs(dec.cTwistDeg), 2)}°`} ${plusUp ? TM.upVerb : TM.downVerb}`
        : twistShiftMm !== undefined ? `${mmFmt(twistShiftMm)} 옮기세요` : `${fmt(Math.abs(dec.cTwistDeg), 2)}° 돌리세요`;
      const details = [`회전축: 판 안에서 루트에 직각 · 수정각 ${fmt(Math.abs(dec.cTwistDeg), 2)}°`];
      if (markShiftMm !== undefined) details.push(`마킹선 이탈 ${fmt(markShiftMm)} mm${R.tolMarkMm !== undefined ? ` (허용 ${fmt(R.tolMarkMm)} mm)` : ''}`);
      else if (!TM.note) details.push('루트 끝을 옮기면 루트선이 마킹선에서 벗어납니다. 많이 옮겨야 하면 마킹·PIECE 형상을 먼저 확인하세요.');
      if (gapMm !== undefined && gapMm >= 0.05) details.push(`예상 루트 갭/간섭 ${fmt(gapMm)} mm${R.tolGapMm !== undefined ? ` (허용 ${fmt(R.tolGapMm)} mm)` : ''}`);
      steps.push({
        kind: 'TWIST', angleDeg: dec.cTwistDeg, mainDeg: Math.abs(dec.cTwistDeg), mainMm: twistShiftMm,
        title: TM.twistTitle ?? '루트 끝 옮기기 · 한쪽 끝을 축으로',
        short: TM.twistShort ?? '루트 끝 옮기기',
        text: TM.upVerb
          ? TM.twistLead !== undefined
            // 현장 방식: 높은 쪽 끝을 내린다 (+r 끝이 올라가야 하면 +r 끝을 고정하고 −r 끝을 내림)
            ? plusUp
              ? `${TM.twistLead}${R.labelPlus} 끝은 그대로 두고, ${R.labelMinus} 끝을 ${twistShiftMm !== undefined ? mmFmt(twistShiftMm) : `${fmt(Math.abs(dec.cTwistDeg), 2)}°`} ${TM.downVerb}`
              : `${TM.twistLead}${R.labelMinus} 끝은 그대로 두고, ${R.labelPlus} 끝을 ${amount}`
            : `${R.labelMinus} 루트 끝은 고정하고, ${R.labelPlus} 루트 끝을 ${amount}`
          : `${R.labelMinus} 루트 끝은 고정하고, ${R.labelPlus} 루트 끝을 ${dir} ${amount}`,
        details,
      });
    }
  }

  const notes: string[] = [];
  if (implausible) notes.push(`${fmt(thetaDeg, 1)}° 차이는 브라켓이 틀어진 값으로 보기 어렵습니다. 휴대폰이 ① 수평판에 밀착됐는지, 빨간 변이 맞는 쪽인지 확인하고 다시 재세요.`);
  else if (undetermined) {
    if (!H.known)
      notes.push(`휴대폰 방향 정보가 없어 기울기 크기만으로 판정했습니다. 실제 θ는 ${fmt(thetaLo, 2)}°~${fmt(thetaHi, 2)}° 사이입니다. 기준을 다시 재고 앱을 켠 채 휴대폰을 들고 오면 바로 판정됩니다.`);
    else if (errBound >= 0.5 * inp.tolAngleDeg)
      notes.push(`방향 오차(±${fmt(H.uncDeg, 1)}°)와 블록 기울기(${fmt(A.alpha, 1)}°) 때문에 판정 오차가 ±${fmt(errBound, 2)}°입니다. 기준을 다시 재고 바로 오세요.`);
    else
      notes.push(`판정 오차 ±${fmt(errBound, 2)}° 때문에 확정할 수 없습니다. θ를 ${fmt(inp.tolAngleDeg - errBound, 2)}° 이하로 더 맞추면 합격이 확정됩니다.`);
  }
  if (!pass && H.known && !implausible && TM.note) notes.push(TM.note);
  if (large && !implausible) notes.push('수정각이 3°를 넘습니다. 1차로 대략 맞춘 뒤 재측정하세요 (반복 모드).');
  if (dec.unobservable) {
    const what = dec.unobservable.kind === 'HINGE' ? '경첩(루트선 축) 회전' : dec.unobservable.kind === 'TWIST' ? '비틀기' : '경첩·비틀기 혼합 회전';
    notes.push(`판정 불가 성분: ${what} — 이 자세에서는 휴대폰으로 확인할 수 없습니다. 마킹선과 normal 부재 거리 실측으로 확인하세요.`);
  }
  if (codes.includes('REMARK'))
    notes.push('평행을 맞추려면 루트가 마킹선을 벗어나야 합니다. 마킹·PIECE 형상·기준 측정 오류를 의심하세요. 임의 수정 금지, 담당자 확인.');
  if (codes.includes('TRIM') && gapMm !== undefined) notes.push(`예상 루트 갭/간섭 ${fmt(gapMm)} mm — 트리밍(루트 재가공)이 필요합니다.`);

  return {
    thetaDeg, dXdeg, dYdeg, tipMm,
    alphaRefDeg: A.alpha, alphaTgtDeg: B.alpha,
    sens1degDeg, rootBoundDeg,
    cRootDeg: dec.cRootDeg, cTwistDeg: dec.cTwistDeg,
    sigmaMin: dec.sigmaMin, unobservable: dec.unobservable,
    plateTopMm, hingeTipMm, twistShiftMm, markShiftMm, gapMm, sagShiftMm, equivPosMm,
    codes, pass, large, steps, notes,
    undetermined, implausible: implausible || undefined, headingKnown: H.known, errBoundDeg: errBound, thetaLoDeg: thetaLo, thetaHiDeg: thetaHi,
  };
}

/**
 * 표준 정렬·루트변에서 루트 양 끝 이름을 자동으로 만든다.
 * 휴대폰 화면을 보는 방향 기준: +r 끝이 휴대폰 오른쪽이면 '오른쪽' 등.
 */
export function autoRootLabels(align: 'TOP' | 'RIGHT' | 'BOTTOM' | 'LEFT', edge: RootEdge, customHAngleDeg?: number): { labelPlus: string; labelMinus: string } {
  const { r } = rootFrame(edge, customHAngleDeg);
  // PIECE → 디바이스 좌표 (frames.pieceToDevice 와 동일, 순환 import 회피)
  const [X, Y] = r;
  const d: [number, number] = align === 'TOP' ? [X, Y] : align === 'RIGHT' ? [Y, -X] : align === 'BOTTOM' ? [-X, -Y] : [-Y, X];
  const name = (v: [number, number]) => (Math.abs(v[0]) >= Math.abs(v[1]) ? (v[0] > 0 ? '오른쪽' : '왼쪽') : v[1] > 0 ? '휴대폰 윗변 쪽' : '휴대폰 아랫변 쪽');
  return { labelPlus: name(d), labelMinus: name([-d[0], -d[1]]) };
}

/** normal 부재 밑동/끝단 거리 실측 교차검증 [deg] */
export function crossCheckDeg(baseDistMm: number, tipDistMm: number, normalLengthMm: number): number {
  return Math.atan2(tipDistMm - baseDistMm, normalLengthMm) * RAD;
}

/** 다점 측정 평균과 점간 최대 편차 */
export function averagePoints(us: V3[]): { mean: V3; spreadDeg: number } {
  let s: V3 = [0, 0, 0];
  for (const u of us) s = add(s, normalize(u));
  const mean = normalize(s);
  let spread = 0;
  for (let i = 0; i < us.length; i++)
    for (let j = i + 1; j < us.length; j++) spread = Math.max(spread, angleBetweenDeg(us[i], us[j]));
  return { mean, spreadDeg: spread };
}
