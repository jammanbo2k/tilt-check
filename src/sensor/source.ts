// 센서 소스 추상화: 실제 DeviceMotion / 개발용 시뮬레이터
import { V3, DEG, normalize, rotate, matVec, scale, add } from '../math/vec';
import { offsetMatrix } from '../math/calibration';

export type SampleListener = (a: V3, t: number) => void;

export interface SensorSource {
  readonly kind: 'device' | 'sim';
  start(): Promise<void>;
  stop(): void;
  onSample(cb: SampleListener): void;
}

/** iOS 13+ 는 사용자 제스처 안에서 권한 요청이 필요 */
export async function requestMotionPermission(): Promise<'granted' | 'denied' | 'not-needed'> {
  const DME: any = (globalThis as any).DeviceMotionEvent;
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

export class DeviceMotionSource implements SensorSource {
  readonly kind = 'device' as const;
  private cb: SampleListener | null = null;
  private handler = (ev: DeviceMotionEvent) => {
    const a = ev.accelerationIncludingGravity;
    if (!a || a.x == null || a.y == null || a.z == null) return;
    this.cb?.([a.x, a.y, a.z], performance.now());
  };
  async start() {
    if (!('DeviceMotionEvent' in globalThis)) throw new Error('이 기기/브라우저는 DeviceMotion을 지원하지 않습니다.');
    if (!globalThis.isSecureContext) throw new Error('센서는 HTTPS 환경에서만 동작합니다.');
    window.addEventListener('devicemotion', this.handler);
  }
  stop() {
    window.removeEventListener('devicemotion', this.handler);
  }
  onSample(cb: SampleListener) {
    this.cb = cb;
  }
}

// ───────────── 시뮬레이터 ─────────────
export interface SimState {
  faceAX: number; // 면 기울기 (PIECE X 둘레, 휴대폰 yaw 0 기준) deg
  faceAY: number;
  fineAX: number; // 미세 조정 (실시간 맞춤 테스트용)
  fineAY: number;
  yawDeg: number; // 면 위에서 휴대폰 회전 (보정 테스트용)
  caseOx: number; // 케이스 돌출부 오프셋 deg
  caseOy: number;
  noiseDeg: number;
  vibrateUntil: number;
  invertSign: boolean; // iOS 부호 반전 모사
  g0: number;
}

export const simState: SimState = {
  faceAX: 0, faceAY: 0, fineAX: 0, fineAY: 0, yawDeg: 0,
  caseOx: 0.8, caseOy: -0.5, noiseDeg: 0.08, vibrateUntil: 0, invertSign: false, g0: 9.80665,
};

function gauss(): number {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function simReading(s: SimState, t: number): V3 {
  const clampA = (x: number) => Math.max(-88, Math.min(88, x));
  const ax = clampA(s.faceAX + s.fineAX) * DEG;
  const ay = clampA(s.faceAY + s.fineAY) * DEG;
  const uB0 = normalize([-Math.tan(ay), Math.tan(ax), 1]);
  const uB = rotate(uB0, [0, 0, 1], -s.yawDeg * DEG);
  let uD = matVec(offsetMatrix(s.caseOx, s.caseOy), uB);
  const nd = (t < s.vibrateUntil ? 2.5 : s.noiseDeg) * DEG;
  uD = normalize(add(uD, [gauss() * nd, gauss() * nd, gauss() * nd]));
  // 크기 잡음 (진동 시 |a| 변동 → 운동 샘플 제거 테스트)
  const mag = s.g0 * (1 + (t < s.vibrateUntil ? gauss() * 0.04 : gauss() * 0.002));
  const a = scale(uD, mag);
  return s.invertSign ? scale(a, -1) : a;
}

export class SimulatorSource implements SensorSource {
  readonly kind = 'sim' as const;
  private cb: SampleListener | null = null;
  private timer: any = null;
  async start() {
    this.stop();
    this.timer = setInterval(() => {
      const t = performance.now();
      this.cb?.(simReading(simState, t), t);
    }, 16);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
  onSample(cb: SampleListener) {
    this.cb = cb;
  }
}
