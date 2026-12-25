// 자이로 방향 이어받기 (§16)
//
// 가속도계는 중력만 보므로 휴대폰이 연직축 둘레로 돈 각도(방위)를 모른다.
// 기준 부재와 대상 부재에서 휴대폰 머리 방향이 다르면(브라켓 ② 방향이 PIECE마다 다름)
// 기준면 기울기 α의 '방향'이 엇갈려 판정 오차 ≈ 2·asin(sin α · sin(Δψ/2)) 가 생긴다.
//
// 이 추적기는 자이로(rotationRate)를 적분해 휴대폰 자세를 계속 따라가고,
// 측정 순간의 방위를 스냅샷으로 남긴다. 두 스냅샷이 같은 연속 구간(chain)에 있으면
// 방위 차이 Δψ와 그 불확실성 δψ를 알 수 있다.
//
//   자세 q : 디바이스→세계 회전 (세계 z = 연직 상방, 방위 원점은 구간 시작 때 임의)
//   적분   : q ← q ⊗ exp(ω·dt)            (ω: 디바이스 좌표 각속도 rad/s, 바이어스 제거)
//   기울기 : 가속도 상방 u 쪽으로 수평축 둘레 보정 (방위는 건드리지 않음)
//   정지   : 1초 창에서 흔들림이 없으면 ω를 0으로 두고(영각속도 갱신) 바이어스를 다시 잡는다
//   방위   : R = Rz(ψ)·T(u),  T(u) = u를 연직으로 보내는 최소 회전 → ψ
import { alignSensitivityDeg } from '../math/compare';
import { V3, M3, DEG, RAD, cross, dot, norm, normalize, sub, add, scale, rotFromTo, transpose, matMul, matVec, rotMat, angleBetweenDeg } from '../math/vec';

export type Quat = [number, number, number, number]; // w, x, y, z

export function qMul(a: Quat, b: Quat): Quat {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}
export function qFromRotVec(r: V3): Quat {
  const a = norm(r);
  if (a < 1e-12) return [1, r[0] / 2, r[1] / 2, r[2] / 2];
  const s = Math.sin(a / 2) / a;
  return [Math.cos(a / 2), r[0] * s, r[1] * s, r[2] * s];
}
export function qNorm(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}
/** q → 회전행렬 (행 우선, 디바이스 벡터 → 세계 벡터) */
export function qToMat(q: Quat): M3 {
  const [w, x, y, z] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
  ];
}
/** 회전행렬 → 회전벡터 (축·각) */
export function rotVecOf(R: M3): V3 {
  const c = Math.max(-1, Math.min(1, (R[0] + R[4] + R[8] - 1) / 2));
  const a = Math.acos(c);
  const v: V3 = [R[7] - R[5], R[2] - R[6], R[3] - R[1]];
  if (a < 1e-9) return scale(v, 0.5);
  const s = Math.sin(a);
  if (s < 1e-6) {
    // 180° 근처: 대각 성분으로 축 복원
    const x = Math.sqrt(Math.max(0, (R[0] + 1) / 2));
    const y = Math.sqrt(Math.max(0, (R[4] + 1) / 2)) * (R[1] >= 0 ? 1 : -1);
    const z = Math.sqrt(Math.max(0, (R[8] + 1) / 2)) * (R[2] >= 0 ? 1 : -1);
    return scale(normalize([x, y, z]), a);
  }
  return scale(v, a / (2 * s));
}

const Z: V3 = [0, 0, 1];
export const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** 자세 R(디바이스→세계)과 그 자세의 상방 u(디바이스 좌표)로 연직축 둘레 방위 [deg] */
export function headingOf(R: M3, uUp: V3): number {
  const T = rotFromTo(uUp, Z);
  const M = matMul(R, transpose(T));
  return Math.atan2(M[3], M[0]) * RAD;
}

export type GyroStatus = 'UNCHECKED' | 'OK' | 'BAD' | 'NONE';

/** 측정 순간의 방위 스냅샷 (기록에 저장) */
export interface HeadingSnap {
  chain: string; // 연속 추적 구간 id. 끊기면 바뀐다. '' = 추적 안 됨
  yawDeg: number; // 방위 (−180~180], 이 구간 안에서만 의미 있음
  turnDeg: number; // 구간 시작부터 연직축 둘레로 돈 누적각 (부호 있음, 배율 오차 추정용)
  accDeg: number; // 구간 시작부터 쌓인 불확실성 지표 (시간·회전 경로 항)
  gyro: GyroStatus;
  t: number;
  src?: 'os'; // 휴대폰 운영체제가 합성한 자세 (없으면 앱이 자이로를 적분한 값) (§26)
  alt?: HeadingSnap; // 같은 순간 앱 적분값 (운영체제 값이 끊겼을 때 대신, 둘이 다르면 오차를 넓힘)
}

/** 방위 불확실성 모델. 현장 '되돌아오기 시험'으로 factor를 맞춘다 */
export interface HeadingModel {
  baseDeg: number; // 놓는 순간 잔여 (자세 필터 지연 등)
  driftDegPerMin: number; // 움직이는 동안 바이어스 잔차
  stillDriftDegPerMin: number; // 놓여 있는 동안
  pathPct: number; // 회전 경로 길이에 비례하는 적분 오차 [%]
  scalePct: number; // 순 방위 변화에 비례하는 배율 오차 [%]
  factor: number; // 전체 배율 (되돌아오기 시험으로 조정)
}
export const DEFAULT_HEADING_MODEL: HeadingModel = {
  baseDeg: 0.2, driftDegPerMin: 0.3, stillDriftDegPerMin: 0.03, pathPct: 0.02, scalePct: 1.0, factor: 1,
};

/**
 * 운영체제 합성 자세(deviceorientation)의 불확실성 모델 (§26).
 * 앱 화면이 잠깐 멈춰도 값이 이어지지만, 현장 확인 전이라 이동 중 오차를 앱 적분보다 크게 잡아 둔다.
 */
export const DEFAULT_OS_MODEL: HeadingModel = {
  baseDeg: 0.3, driftDegPerMin: 0.5, stillDriftDegPerMin: 0.05, pathPct: 0.02, scalePct: 1.0, factor: 1,
};

export type HeadingLossReason = 'NO_SNAP' | 'NO_GYRO' | 'GYRO_BAD' | 'LOST';
export interface HeadingDelta {
  known: boolean;
  dPsiDeg: number; // 대상 방위 − 기준 방위
  uncDeg: number; // δψ (모르면 180)
  reason?: HeadingLossReason;
  src?: 'os' | 'app';
  agree?: boolean; // 두 방법이 모두 이어졌고 서로의 오차 안에서 같음 → 한쪽만 확인됐어도 믿을 수 있음
  mismatch?: boolean; // 두 방법이 서로 다른 값을 냄 → 오차를 그만큼 넓힘
}

/**
 * 두 스냅샷 사이 방위 차이와 불확실성.
 * 운영체제 자세가 이어졌으면 그 값을 쓰고, 끊겼으면 앱 적분값을 쓴다.
 * 둘 다 있는데 서로의 오차를 넘게 다르면 어느 쪽이 맞는지 모르므로 차이만큼 오차를 넓힌다 (틀린 합격 방지).
 */
export function headingDelta(a: HeadingSnap | undefined, b: HeadingSnap | undefined, m: HeadingModel, mOs: HeadingModel = DEFAULT_OS_MODEL): HeadingDelta {
  const pick = (s: HeadingSnap | undefined, os: boolean) => (!s ? undefined : (s.src === 'os') === os ? s : os ? undefined : s.alt);
  const app = deltaOne(pick(a, false), pick(b, false), m);
  const ao = pick(a, true), bo = pick(b, true);
  if (!ao || !bo) return app;
  const os = deltaOne(ao, bo, mOs);
  if (!os.known) return app.known ? { ...app, src: 'app' } : os;
  if (app.known) {
    const gap = Math.abs(wrap180(os.dPsiDeg - app.dPsiDeg));
    if (gap > os.uncDeg + app.uncDeg) return { ...os, src: 'os', uncDeg: Math.min(180, Math.max(os.uncDeg, gap)), mismatch: true };
    return { ...os, src: 'os', agree: true };
  }
  return { ...os, src: 'os' };
}

function deltaOne(a: HeadingSnap | undefined, b: HeadingSnap | undefined, m: HeadingModel): HeadingDelta {
  const unknown = (reason: HeadingLossReason): HeadingDelta => ({ known: false, dPsiDeg: 0, uncDeg: 180, reason });
  if (!a || !b) return unknown('NO_SNAP');
  if (a.gyro === 'NONE' || b.gyro === 'NONE') return unknown('NO_GYRO');
  if (b.gyro === 'BAD') return unknown('GYRO_BAD'); // 나중 값 기준: 기준을 잰 뒤 방향 확인을 통과했으면 기준을 다시 잴 필요 없음
  if (!a.chain || a.chain !== b.chain) return unknown('LOST');
  const d = wrap180(b.yawDeg - a.yawDeg);
  const unc = m.baseDeg + m.factor * (Math.max(0, b.accDeg - a.accDeg) + (m.scalePct / 100) * Math.abs(b.turnDeg - a.turnDeg));
  if (unc >= 90) return { ...unknown('LOST'), uncDeg: 180 };
  return { known: true, dPsiDeg: d, uncDeg: unc };
}

/**
 * 보정(케이스·돌출부 기울기 M)을 방위에도 적용: 센서 기준 방위 → 뒷면 접촉판 기준 방위 (§26).
 * R_센서 = Rz(ψ)·T(u_raw), R_판 = R_센서·M. 가파른 면에서 휴대폰 방향이 달라질 때 돌출부 기울기가 θ에 새는 것을 막는다.
 */
export function plateSnap(s: HeadingSnap, uRaw: V3, M: M3): HeadingSnap {
  const Rb = matMul(matMul(rotMat(Z, s.yawDeg * DEG), rotFromTo(normalize(uRaw), Z)), M);
  const out: HeadingSnap = { ...s, yawDeg: headingOf(Rb, [Rb[6], Rb[7], Rb[8]]) };
  if (s.alt) out.alt = plateSnap(s.alt, uRaw, M);
  return out;
}

export interface Placement { u: V3; snap?: HeadingSnap }
/**
 * 같은 면에 두 번 놓은 측정을 합침 (§27). 휴대폰을 조금 돌려 놓아도 되도록 면 법선끼리 비교·평균한다.
 * diffDeg = 두 면 법선의 차이. 결과는 두 번째 자세에서 본 '평균 면'에 놓인 가상의 휴대폰 값.
 */
export function mergePlacements(a: Placement, b: Placement, hd: HeadingDelta): Placement & { diffDeg: number } {
  const tilt = (u: V3) => angleBetweenDeg(u, Z);
  if (!hd.known || !b.snap) return { ...b, diffDeg: Math.abs(tilt(a.u) - tilt(b.u)) };
  const N = refNormalInTarget(a.u, b.u, hd.dPsiDeg);
  const S = rotFromTo(Z, normalize(add(N, Z)));
  return { u: normalize(matVec(transpose(S), b.u)), snap: plateSnap(b.snap, b.u, S), diffDeg: angleBetweenDeg(N, Z) };
}

/** 방위 불확실성 δψ와 기준면 기울기 α가 만드는 판정 오차 한계 [deg] */
export function headingErrorBoundDeg(alphaRefDeg: number, uncDeg: number): number {
  return alignSensitivityDeg(alphaRefDeg, Math.min(180, uncDeg));
}

/**
 * 대상 판 좌표에서 본 기준면 법선 (§26). 두 면의 실제 각도는 이 벡터와 ẑ 사이 각이다.
 * 중력 방향만 비교하면(아래 yawAlignedRef) 연직축 둘레로 어긋난 성분이 안 보여, 면이 가파를수록
 * 어긋남이 작게 나온다 (65° 면에서 최대 cos 65° ≈ 0.42배).
 */
export function refNormalInTarget(uRef: V3, uTgt: V3, dPsiDeg: number): V3 {
  const Tr = rotFromTo(uRef, Z);
  const Tt = rotFromTo(uTgt, Z);
  return normalize(matVec(matMul(transpose(Tt), matMul(rotMat(Z, -dPsiDeg * DEG), Tr)), Z));
}

/**
 * 기준면 측정값을 '대상과 같은 방위로 놓았을 때 읽혔을 값'으로 바꾼다.
 *   R_x = Rz(ψ_x)·T(u_x),  P = R_tᵀ R_r (기준 판 좌표 → 대상 판 좌표)
 *   m = P ẑ (대상 판 좌표에서 본 기준면 법선),  S = 최소회전(ẑ→m)
 *   결과 = Sᵀ u_t  : 기준면 위, 대상과 같은 방위의 가상 휴대폰이 읽는 상방
 * 두 입력은 같은 판(디바이스, 보정 후) 좌표의 상방 단위벡터.
 */
export function yawAlignedRef(uRef: V3, uTgt: V3, dPsiDeg: number): V3 {
  const m = refNormalInTarget(uRef, uTgt, dPsiDeg);
  const S = rotFromTo(Z, m);
  return normalize(matVec(transpose(S), normalize(uTgt)));
}

export interface UnitGuess { scale: number; sign: 1 | -1 }

export type BreakReason = 'GAP' | 'CLOCK' | 'HIDDEN' | 'NO_GYRO' | 'DISAGREE' | 'UNIT' | 'AXIS' | 'STOP' | 'OTHER';
export const BREAK_REASON_LABEL: Record<BreakReason, string> = {
  GAP: '센서 값이 0.3초 넘게 멈춤',
  CLOCK: '센서 시각이 거꾸로 감',
  HIDDEN: '화면이 꺼졌거나 다른 앱으로 감',
  NO_GYRO: '자이로 값이 빠짐',
  DISAGREE: '자이로 자세와 가속도 자세가 어긋남',
  UNIT: '자이로 단위·부호가 바뀜',
  AXIS: '가속도 축 부호가 바뀜',
  STOP: '센서가 꺼짐',
  OTHER: '기타',
};

/**
 * deviceorientation (alpha, beta, gamma) → 디바이스→세계 회전.  R = Rz(α)·Rx(β)·Ry(γ) (W3C 규격)
 */
export function eulerToMat(alpha: number, beta: number, gamma: number): M3 {
  return matMul(matMul(rotMat(Z, alpha * DEG), rotMat([1, 0, 0], beta * DEG)), rotMat([0, 1, 0], gamma * DEG));
}
/** 위의 역변환 (시뮬레이터용) */
export function matToEuler(R: M3): [number, number, number] {
  const b = Math.asin(Math.max(-1, Math.min(1, R[7])));
  return [Math.atan2(-R[1], R[4]) * RAD, b * RAD, Math.atan2(-R[6], R[8]) * RAD];
}

/**
 * 운영체제가 합성한 자세를 이어받는 추적기 (§26).
 * 자이로 적분을 휴대폰 쪽에서 하므로 앱 화면이 잠깐 멈춰 값을 놓쳐도 방위가 어긋나지 않는다.
 */
export class OsHeading {
  status: GyroStatus = 'UNCHECKED';
  model: HeadingModel = { ...DEFAULT_OS_MODEL };
  breaks = 0;
  private R: M3 | null = null;
  private session = Math.random().toString(36).slice(2, 8);
  private seq = 0;
  private chain = '';
  private yaw = 0;
  private turn = 0;
  private acc = 0;
  private t = 0;
  private badFor = 0;

  /** 새 자세 (정지 중에는 브라우저가 이벤트를 보내지 않을 수 있음) */
  update(R: M3, t: number) {
    if (this.R && this.chain) {
      const phi = rotVecOf(matMul(transpose(this.R), R));
      this.turn += matVec(this.R, phi)[2] * RAD;
      this.acc += (this.model.pathPct / 100) * norm(phi) * RAD;
    } else {
      this.chain = `o${this.session}-${++this.seq}`;
      this.turn = 0; this.acc = 0; this.badFor = 0;
    }
    this.R = R;
    this.yaw = headingOf(R, [R[6], R[7], R[8]]);
    this.t = t;
  }
  /** 가속도 표본마다: 시간 오차를 쌓고, 중력 방향이 5° 넘게 1초 이상 어긋나면 믿지 않고 새로 시작 */
  tick(up: V3, quasi: boolean, still: boolean, dt: number, t: number) {
    if (!this.R || !this.chain) return;
    const m = this.model;
    this.acc += ((still ? m.stillDriftDegPerMin : m.driftDegPerMin) * Math.max(0, dt)) / 60;
    this.t = t;
    this.badFor = quasi && still && angleBetweenDeg(up, [this.R[6], this.R[7], this.R[8]]) > 5 ? this.badFor + dt : 0;
    if (this.badFor > 1) this.breakChain();
  }
  breakChain() {
    if (this.chain) this.breaks++;
    this.R = null;
    this.chain = '';
  }
  get active() { return !!this.chain; }
  snapshot(): HeadingSnap | undefined {
    if (!this.chain) return undefined;
    return { chain: this.chain, yawDeg: this.yaw, turnDeg: this.turn, accDeg: this.acc, gyro: this.status, t: this.t, src: 'os' };
  }
}

/** 자이로 방향 추적기 */
export class HeadingTracker {
  /** 운영체제 합성 자세 (있으면 우선 사용) */
  readonly os = new OsHeading();
  // 원시 rotationRate → rad/s 변환 (W3C 규격은 deg/s, 오른손 법칙)
  unitScale = DEG;
  sign: 1 | -1 = 1;
  status: GyroStatus = 'UNCHECKED';
  model: HeadingModel = { ...DEFAULT_HEADING_MODEL };
  onUnitDetected: ((g: UnitGuess) => void) | null = null;

  hasGyro = false;
  still = false;
  biasKnown = false;
  bias: V3 = [0, 0, 0];
  breaks = 0;

  private q: Quat | null = null;
  private session = Math.random().toString(36).slice(2, 8);
  private seq = 0;
  private chain = '';
  private lastT = 0;
  private yaw = 0;
  private turn = 0;
  private acc = 0;
  private stillFor = 0;
  private disagreeFor = 0;
  private omPrev: V3 | null = null;
  corrGain = 1;
  private uPrev: V3 | null = null;
  private prevQuasi = false;
  private win: { t: number; w: V3; u: V3 }[] = [];
  // 단위·부호 판별 회귀 (자세가 바뀌는 준정적 샘플: 가속도 변화 ≈ u × ω dt)
  private regNum = 0;
  private regDen = 0;
  private regRot = 0;
  unitLocked = false;

  /** 단위·부호를 이미 확인한 기기면 고정 */
  setUnit(g: UnitGuess, locked: boolean) {
    if (g.scale !== this.unitScale || g.sign !== this.sign) this.breakChain('UNIT');
    this.unitScale = g.scale;
    this.sign = g.sign;
    this.unitLocked = locked;
  }

  /** 마지막으로 추적이 끊긴 이유와 시각 (진단용) */
  breakReason: BreakReason | '' = '';
  breakAt = 0;
  private noteBreak(r: BreakReason) {
    this.breaks++;
    this.breakReason = r;
    this.breakAt = this.lastT;
  }

  breakChain(reason: BreakReason = 'OTHER') {
    // 화면이 꺼지거나 센서가 멈추면 운영체제 자세의 방위 원점도 바뀔 수 있다
    if (reason === 'HIDDEN' || reason === 'STOP' || reason === 'NO_GYRO') this.os.breakChain();
    if (this.q) this.noteBreak(reason);
    this.q = null;
    this.chain = '';
  }

  private init(up: V3, t: number) {
    const ax = cross(up, Z);
    const s = norm(ax);
    const ang = Math.atan2(s, dot(up, Z));
    this.q = s < 1e-9 ? (dot(up, Z) > 0 ? [1, 0, 0, 0] : [0, 1, 0, 0]) : qFromRotVec(scale(ax, ang / s));
    this.seq++;
    this.chain = `${this.session}-${this.seq}`;
    this.yaw = headingOf(qToMat(this.q), up);
    this.turn = 0;
    this.acc = 0;
    this.win = [];
    this.stillFor = 0;
    this.disagreeFor = 0;
    this.omPrev = null;
    this.lastT = t;
  }

  /**
   * @param up 가속도계 상방 단위벡터 (디바이스 좌표)
   * @param magRatio |a| / g0
   * @param w rotationRate 원시값 [x(beta), y(gamma), z(alpha)] 또는 null
   * @param t ms
   */
  update(up: V3, magRatio: number, w: V3 | null, t: number) {
    if (!w || !w.every((x) => Number.isFinite(x))) {
      this.hasGyro = false;
      this.breakChain('NO_GYRO');
      this.lastT = t;
      return;
    }
    this.hasGyro = true;
    const dt = (t - this.lastT) / 1000;
    this.lastT = t;
    const quasi = Math.abs(magRatio - 1) < 0.03;
    this.os.tick(up, quasi, this.still, Math.min(5, Math.max(0, dt)), t);
    if (this.q && dt <= 0 && dt > -0.001) return; // 같은 시각에 몰려 온 샘플(타이머 정밀도)은 건너뜀
    if (!this.q || !(dt > 0) || dt > 0.3) {
      if (this.q) this.noteBreak(dt > 0.3 ? 'GAP' : 'CLOCK');
      this.init(up, t);
      this.uPrev = up;
      this.prevQuasi = quasi;
      return;
    }

    if (!this.unitLocked) {
      this.regress(up, w, dt, quasi, t);
      if (!this.q) { this.init(up, t); this.uPrev = up; this.prevQuasi = quasi; return; }
    }

    const wr = scale(w, this.unitScale * this.sign);
    // 정지 판정 (1초 창)
    this.win.push({ t, w: wr, u: up });
    while (this.win.length > 2 && this.win[0].t < t - 1000) this.win.shift();
    const span = (t - this.win[0].t) / 1000;
    let mw: V3 = [0, 0, 0];
    let mu: V3 = [0, 0, 0];
    for (const x of this.win) { mw = add(mw, x.w); mu = add(mu, x.u); }
    mw = scale(mw, 1 / this.win.length);
    mu = normalize(mu);
    let dev = 0;
    let tilt = 0;
    for (const x of this.win) { dev = Math.max(dev, norm(sub(x.w, mw))); tilt = Math.max(tilt, angleBetweenDeg(x.u, mu)); }
    this.still = span >= 0.8 && quasi && dev < 0.6 * DEG && norm(mw) < 1.5 * DEG && tilt < 0.5;
    if (this.still) {
      // 처음 잡을 때는 창 평균 그대로, 이후에는 1초 시정수로 따라감
      this.bias = this.biasKnown ? add(this.bias, scale(sub(mw, this.bias), Math.min(1, dt / 1))) : mw;
      this.stillFor += dt;
      this.biasKnown = true;
    } else this.stillFor = 0;
    const om: V3 = this.still ? [0, 0, 0] : sub(wr, this.bias);

    // 적분: 사다리꼴 + 2표본 원추(coning) 보정  φ = (ω₀+ω₁)/2·dt + (ω₀×ω₁)·dt²/12
    const o0 = this.omPrev ?? om;
    const phi = add(scale(add(o0, om), dt / 2), scale(cross(o0, om), (dt * dt) / 12));
    this.omPrev = om;
    let q = qMul(this.q, qFromRotVec(phi));
    if (quasi) {
      const R0 = qToMat(q);
      const uPred: V3 = [R0[6], R0[7], R0[8]];
      const e = cross(up, uPred); // u_pred 를 u 쪽으로 (수평축 → 방위 불변)
      q = qMul(q, qFromRotVec(scale(e, (this.still ? 3 : 0.8) * this.corrGain * dt)));
    }
    this.q = qNorm(q);
    const R = qToMat(this.q);
    const uP: V3 = [R[6], R[7], R[8]];
    // 자세 필터가 가속도와 1초 넘게 20° 이상 어긋나면 추적이 깨진 것 → 새 구간
    this.disagreeFor = quasi && angleBetweenDeg(up, uP) > 20 ? this.disagreeFor + dt : 0;
    if (this.disagreeFor > 1) {
      this.noteBreak('DISAGREE');
      this.init(up, t);
      this.uPrev = up;
      return;
    }
    const yaw = headingOf(R, uP);
    // 누적 회전: 세계 연직 성분 (특이점 없음, 배율 오차 추정용)
    this.turn += matVec(R, phi)[2] * RAD;
    this.yaw = yaw;
    const m = this.model;
    const drift = this.still ? m.stillDriftDegPerMin : this.biasKnown ? m.driftDegPerMin : 3 * m.driftDegPerMin;
    this.acc += (m.pathPct / 100) * norm(phi) * RAD + (drift * dt) / 60;
    // 화면이 멈춘 동안(0.05초 넘는 빈틈)에는 그 사이 회전을 모른다 → 빈틈 × 각속도만큼 오차로 잡는다 (§26)
    if (dt > 0.05) this.acc += (dt - 0.017) * Math.max(norm(om), norm(o0)) * RAD;
    this.uPrev = up;
    this.prevQuasi = quasi;
  }

  /**
   * 준정적(|a|≈g)인 두 시점 사이(0.1~0.5초)의 가속도 상방 변화와, 그 사이 자이로가 예측한 변화를 비교.
   * 예측은 규격(deg/s, 오른손) 가정: du ≈ Σ u × (w·DEG) dt → 기울기 k = 실제/예측
   *   k≈+1 규격, k≈−1 부호 반전, k≈+57 rad/s 보고, k≈−57 둘 다
   */
  private segU: V3 | null = null;
  private segT = 0;
  private segP: V3 = [0, 0, 0];
  private regress(up: V3, w: V3, dt: number, quasi: boolean, t: number) {
    if (this.segU) this.segP = add(this.segP, scale(cross(this.uPrev ?? up, scale(w, DEG)), dt));
    if (!quasi) return;
    const el = t - this.segT;
    if (!this.segU || el > 500) { this.segU = up; this.segT = t; this.segP = [0, 0, 0]; return; }
    if (el < 100) return;
    const du = sub(up, this.segU);
    const p = this.segP;
    this.segU = up; this.segT = t; this.segP = [0, 0, 0];
    const dn = norm(du);
    if (dn < 0.0175) return; // 1° 미만 변화는 잡음과 구분 안 됨
    this.regNum += dot(du, p);
    this.regDen += dot(p, p);
    this.regRot += dn;
    if (this.regRot < 1.2) return; // 자세 변화 약 70° 이상 모이면 판정
    const k = this.regNum / this.regDen;
    const a = Math.abs(k);
    const sign: 1 | -1 = k >= 0 ? 1 : -1;
    let g: UnitGuess | null = null;
    if (a > 0.6 && a < 1.6) g = { scale: DEG, sign };
    else if (a > 35 && a < 90) g = { scale: 1, sign };
    if (g) {
      this.unitLocked = true;
      if (g.scale !== this.unitScale || g.sign !== this.sign) {
        this.unitScale = g.scale;
        this.sign = g.sign;
        this.breakChain('UNIT');
      }
      this.onUnitDetected?.(g);
    }
    // 맞는 후보가 없으면 판단을 미룬다. 자이로 불량 판정은 보정 때 180° 돌림 확인으로만 한다
  }

  get unitGuessK(): number { return this.regDen ? this.regNum / this.regDen : NaN; }

  snapshot(): HeadingSnap {
    const app = this.appSnapshot();
    const os = this.hasGyro ? this.os.snapshot() : undefined; // 자이로 없는 기기의 자세값은 방위가 없으므로 쓰지 않는다
    return os ? { ...os, alt: app } : app;
  }
  /** 앱이 직접 적분한 값만 */
  appSnapshot(): HeadingSnap {
    return {
      chain: this.q ? this.chain : '',
      yawDeg: this.yaw,
      turnDeg: this.turn,
      accDeg: this.acc,
      gyro: this.hasGyro ? this.status : 'NONE',
      t: this.lastT,
    };
  }

  get tracking() { return !!this.q && this.hasGyro && this.status !== 'BAD'; }
}
