// 센서 소스 추상화: 실제 DeviceMotion / 개발용 시뮬레이터
import { V3, M3, DEG, RAD, normalize, matVec, scale, add, rotFromTo, matMul, transpose, rotMat } from '../math/vec';
import { rotVecOf, eulerToMat, matToEuler } from './heading';
import { offsetMatrix } from '../math/calibration';

/** a: accelerationIncludingGravity, w: rotationRate 를 디바이스 [x, y, z] 축 순서로 (deg/s 원시값, 없으면 null) */
export type SampleListener = (a: V3, t: number, w: V3 | null) => void;
/** 운영체제 합성 자세 (디바이스→세계 회전, 방위 원점은 임의) */
export type OrientationListener = (R: M3, t: number) => void;

export interface SensorSource {
  readonly kind: 'device' | 'sim';
  start(): Promise<void>;
  stop(): void;
  onSample(cb: SampleListener): void;
  onOrientation(cb: OrientationListener): void;
}

/** iOS 13+ 는 사용자 제스처 안에서 권한 요청이 필요 */
export async function requestMotionPermission(): Promise<'granted' | 'denied' | 'not-needed'> {
  const DME: any = (globalThis as any).DeviceMotionEvent;
  const DOE: any = (globalThis as any).DeviceOrientationEvent;
  if (DOE && typeof DOE.requestPermission === 'function') { try { await DOE.requestPermission(); } catch { /* 없어도 앱 적분으로 동작 */ } }
  if (DME && typeof DME.requestPermission === 'function') {
    try {
      const r = await DME.requestPermission();
      return r === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  }
  return 'not-needed';
}

/**
 * DeviceMotionEvent.rotationRate → 디바이스 축 [x, y, z].
 * 규격과 Chrome·Safari·Firefox 구현 모두 alpha = x축, beta = y축, gamma = z축 회전 속도(deg/s).
 * (deviceorientation 의 alpha = z축과 이름만 같고 축이 다르다. v1.4~v1.6은 이것을 z/x/y 로 잘못 읽어
 *  실제 휴대폰에서 자세 추적이 깨지고 보정 때 '도중에 끊겨 확인 못 함'이 났다)
 */
export function rotationRateVec(r: { alpha: number | null; beta: number | null; gamma: number | null } | null | undefined): V3 | null {
  if (!r || r.alpha == null || r.beta == null || r.gamma == null) return null;
  const w: V3 = [r.alpha, r.beta, r.gamma];
  return w.every((x) => Number.isFinite(x)) ? w : null;
}

export class DeviceMotionSource implements SensorSource {
  readonly kind = 'device' as const;
  private cb: SampleListener | null = null;
  private ocb: OrientationListener | null = null;
  private ohandler = (ev: DeviceOrientationEvent) => {
    // absolute = 나침반 기준. 철 구조물 옆에서는 크게 틀어지므로 쓰지 않는다
    if (ev.absolute || ev.alpha == null || ev.beta == null || ev.gamma == null) return;
    this.ocb?.(eulerToMat(ev.alpha, ev.beta, ev.gamma), performance.now());
  };
  private handler = (ev: DeviceMotionEvent) => {
    const a = ev.accelerationIncludingGravity;
    if (!a || a.x == null || a.y == null || a.z == null) return;
    this.cb?.([a.x, a.y, a.z], performance.now(), rotationRateVec(ev.rotationRate));
  };
  async start() {
    if (!('DeviceMotionEvent' in globalThis)) throw new Error('이 기기/브라우저는 DeviceMotion을 지원하지 않습니다.');
    if (!globalThis.isSecureContext) throw new Error('센서는 HTTPS 환경에서만 동작합니다.');
    window.addEventListener('devicemotion', this.handler);
    window.addEventListener('deviceorientation', this.ohandler);
  }
  stop() {
    window.removeEventListener('devicemotion', this.handler);
    window.removeEventListener('deviceorientation', this.ohandler);
  }
  onSample(cb: SampleListener) {
    this.cb = cb;
  }
  onOrientation(cb: OrientationListener) {
    this.ocb = cb;
  }
}

// ───────────── 시뮬레이터 ─────────────
//
// 세계 W = 기준면 위에 방위 0으로 놓인 휴대폰의 좌표.
// 면 기울기(face+fine)는 W 기준, 휴대폰은 면 법선 둘레로 (yaw + pieceYaw) 만큼 돌아 놓인다.
//   R_p = R_face · Rz(ψ),  R_face = 최소회전(u0 → ẑ),  u0 = 면 기울기가 만드는 상방
//   센서 좌표: u_D = M u_B  →  R_s = R_p · Mᵀ
// 자이로 = 연속 두 자세의 상대 회전 / dt (센서 좌표, deg/s) + 바이어스 + 잡음
export interface SimState {
  faceAX: number; // 면 기울기 (W의 X 둘레) deg
  faceAY: number;
  fineAX: number; // 미세 조정 (실시간 맞춤 테스트용)
  fineAY: number;
  yawDeg: number; // 면 위에서 휴대폰 회전 (보정 테스트용)
  pieceYawDeg: number; // 대상 PIECE에서 휴대폰 머리 방향 (② 방향이 PIECE마다 다름)
  caseOx: number; // 케이스 돌출부 오프셋 deg
  caseOy: number;
  noiseDeg: number;
  vibrateUntil: number;
  wobbleUntil: number; // 들고 이동 중 (큰 회전 + 가속)
  pauseUntil: number; // 이 시각까지 샘플 없음 (화면 꺼짐 모사)
  invertSign: boolean; // iOS 부호 반전 모사
  gyroBias: V3; // deg/s
  gyroNoise: number; // deg/s
  gyroRad: boolean; // 구형 브라우저: rad/s 로 보고
  gyroInvert: boolean; // 부호 반전 보고
  noGyro: boolean;
  noOs: boolean; // 운영체제 자세 이벤트 없음
  osYawDrift: number; // 운영체제 방위 흐름 [°/분]
  g0: number;
}

export const simState: SimState = {
  faceAX: 0, faceAY: 0, fineAX: 0, fineAY: 0, yawDeg: 0, pieceYawDeg: 0,
  caseOx: 0.8, caseOy: -0.5, noiseDeg: 0.08, vibrateUntil: 0, wobbleUntil: 0, pauseUntil: 0, invertSign: false,
  gyroBias: [0.04, -0.03, 0.05], gyroNoise: 0.05, gyroRad: false, gyroInvert: false, noGyro: false, noOs: false, osYawDrift: 0, g0: 9.80665,
};

function gauss(): number {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

type Pose = { ax: number; ay: number; psi: number; ox: number; oy: number };
const Zv: V3 = [0, 0, 1];

/** 센서 좌표 → W 회전 */
export function simPose(p: Pose, wob: M3 | null): M3 {
  const clampA = (x: number) => Math.max(-88, Math.min(88, x));
  const ax = clampA(p.ax) * DEG;
  const ay = clampA(p.ay) * DEG;
  const u0 = normalize([-Math.tan(ay), Math.tan(ax), 1]);
  const Rp = matMul(rotFromTo(u0, Zv), rotMat(Zv, p.psi * DEG));
  const Rs = matMul(Rp, transpose(offsetMatrix(p.ox, p.oy)));
  return wob ? matMul(wob, Rs) : Rs;
}

/** 이동 중 흔들림: 시작·끝에서 0으로 이어지는 큰 회전 */
function wobble(t: number, until: number, since: number): M3 | null {
  if (t >= until || t < since) return null;
  const T = (t - since) / 1000;
  const L = (until - since) / 1000;
  // 부드러운 시작·끝 (각속도가 끊기지 않게)
  const ramp = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, x)));
  const env = Math.min(ramp(T / 0.8), ramp((L - T) / 0.8));
  const a1 = 50 * env * Math.sin(2 * Math.PI * 0.7 * T);
  const a2 = 35 * env * Math.sin(2 * Math.PI * 1.3 * T + 1);
  const a3 = 70 * env * Math.sin(2 * Math.PI * 0.4 * T + 2);
  return matMul(rotMat([1, 0, 0], a1 * DEG), matMul(rotMat([0, 1, 0], a2 * DEG), rotMat(Zv, a3 * DEG)));
}

/** 정적 판독 (단위 테스트·호환용) */
export function simReading(s: SimState, t: number): V3 {
  const R = simPose({ ax: s.faceAX + s.fineAX, ay: s.faceAY + s.fineAY, psi: s.yawDeg + s.pieceYawDeg, ox: s.caseOx, oy: s.caseOy }, null);
  return accelFrom(R, s, t, false);
}

function accelFrom(R: M3, s: SimState, t: number, moving: boolean): V3 {
  let uD: V3 = [R[6], R[7], R[8]]; // Rᵀ ẑ
  const nd = (t < s.vibrateUntil ? 2.5 : s.noiseDeg) * DEG;
  uD = normalize(add(uD, [gauss() * nd, gauss() * nd, gauss() * nd]));
  // 크기 잡음 (진동·이동 시 |a| 변동 → 운동 샘플 제거 테스트)
  const mag = s.g0 * (1 + (t < s.vibrateUntil || moving ? gauss() * 0.06 : gauss() * 0.002));
  const a = scale(uD, mag);
  return s.invertSign ? scale(a, -1) : a;
}

const IDM: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const approach = (cur: number, tgt: number, maxStep: number) => (Math.abs(tgt - cur) <= maxStep ? tgt : cur + Math.sign(tgt - cur) * maxStep);

export class SimulatorSource implements SensorSource {
  readonly kind = 'sim' as const;
  private cb: SampleListener | null = null;
  private ocb: OrientationListener | null = null;
  private t0 = 0;
  private timer: any = null;
  private cur: Pose | null = null;
  private prevR: M3 | null = null;
  private prevPose: Pose | null = null;
  private prevT = 0;
  private wobSince = 0;
  private wobUntil = 0;
  async start() {
    this.stop();
    this.timer = setInterval(() => { const t = performance.now(); if (t >= simState.pauseUntil) this.tick(t); }, 16);
  }
  /** 한 틱 (테스트에서 직접 호출 가능) */
  tick(t: number) {
    const s = simState;
    const tgt: Pose = { ax: s.faceAX + s.fineAX, ay: s.faceAY + s.fineAY, psi: s.yawDeg + s.pieceYawDeg, ox: s.caseOx, oy: s.caseOy };
    const dt = this.prevT ? Math.max(0.001, (t - this.prevT) / 1000) : 0.016;
    if (!this.cur) this.cur = { ...tgt };
    else {
      // 값이 바뀌면 사람이 옮기듯 부드럽게 (방위 360°/s, 기울기 30°/s)
      this.cur = {
        ax: approach(this.cur.ax, tgt.ax, 30 * dt), ay: approach(this.cur.ay, tgt.ay, 30 * dt),
        psi: approach(this.cur.psi, tgt.psi, 360 * dt), ox: tgt.ox, oy: tgt.oy,
      };
    }
    if (s.wobbleUntil !== this.wobUntil) { this.wobUntil = s.wobbleUntil; this.wobSince = t; }
    const wob = wobble(t, this.wobUntil, this.wobSince);
    const R = simPose(this.cur, wob);
    let w: V3 | null = null;
    if (!s.noGyro) {
      // 실제 센서처럼 그 순간의 각속도: 흔들림은 해석적 순간값(±0.5 ms 중앙차분),
      // 사람이 옮기는 값 변화(방위·기울기 이동)는 틱 평균
      const eps = 0.5;
      const wobRate = wob ? rotVecOf(matMul(transpose(simPose(this.cur, wobble(t - eps, this.wobUntil, this.wobSince) ?? IDM)), simPose(this.cur, wobble(t + eps, this.wobUntil, this.wobSince) ?? IDM))) : null;
      const rel = this.prevR ? rotVecOf(matMul(transpose(this.prevR), R)) : [0, 0, 0] as V3;
      const slew = this.prevPose ? rotVecOf(matMul(transpose(simPose(this.prevPose, wob)), R)) : [0, 0, 0] as V3;
      const n = s.gyroNoise;
      w = [0, 1, 2].map((i) => (wobRate ? (wobRate[i] / (2 * eps / 1000)) + slew[i] / dt : rel[i] / dt) * RAD + s.gyroBias[i] + gauss() * n) as V3;
      if (s.gyroRad) w = scale(w, DEG);
      if (s.gyroInvert) w = scale(w, -1);
      // 실제 브라우저와 같은 이벤트 형식(alpha = x, beta = y, gamma = z)으로 만들어 같은 변환을 거친다
      w = rotationRateVec({ alpha: w[0], beta: w[1], gamma: w[2] });
    }
    this.prevR = R;
    this.prevPose = { ...this.cur };
    this.prevT = t;
    const moving = !!wob;
    if (!s.noOs && !s.noGyro) {
      // 실제 브라우저처럼 0.1° 단위로 반올림된 각도로 만들어 같은 변환을 거친다
      this.t0 ||= t;
      const r1 = (x: number) => Math.round(x * 10) / 10;
      const e = matToEuler(matMul(rotMat(Zv, ((s.osYawDrift * (t - this.t0)) / 60000 + 37) * DEG), R));
      this.ocb?.(eulerToMat(r1(e[0]), r1(e[1]), r1(e[2])), t);
    }
    this.cb?.(accelFrom(R, s, t, moving), t, w);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
  onOrientation(cb: OrientationListener) {
    this.ocb = cb;
  }
  onSample(cb: SampleListener) {
    this.cb = cb;
  }
}
