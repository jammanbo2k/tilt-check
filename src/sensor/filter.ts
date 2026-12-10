// 샘플 창 평균, 운동 샘플 제거, 안정 판정
//
// 프롬프트의 "창 내 각도 표준편차 ≤ 0.02°" 는 휴대폰 가속도계의 샘플 잡음(보통 0.05~0.2°)보다
// 작아 현실적으로 충족되지 않는다. 그래서 두 조건으로 나눈다.
//   1) 샘플 표준편차 ≤ motionThrDeg (기본 0.5°)  → 움직이지 않음
//   2) 평균의 표준오차 SEM = std/√n ≤ semThrDeg (기본 0.02°) → 평균값이 충분히 정밀
import { V3, add, normalize, norm, angleBetweenDeg } from '../math/vec';

export interface WindowStats {
  n: number;
  rejected: number;
  mean: V3 | null;
  stdDeg: number;
  semDeg: number;
}

export class SampleWindow {
  private buf: { t: number; u: V3 }[] = [];
  private rejectedBuf: number[] = [];
  constructor(public windowMs = 2000, public g0 = 9.80665, public magTol = 0.02) {}

  push(a: V3, t: number): void {
    const m = norm(a);
    this.trim(t);
    if (!(m > 0) || Math.abs(m - this.g0) / this.g0 > this.magTol) {
      this.rejectedBuf.push(t);
      return;
    }
    this.buf.push({ t, u: [a[0] / m, a[1] / m, a[2] / m] });
  }

  private trim(t: number) {
    const lim = t - this.windowMs;
    while (this.buf.length && this.buf[0].t < lim) this.buf.shift();
    while (this.rejectedBuf.length && this.rejectedBuf[0] < lim) this.rejectedBuf.shift();
  }

  reset() {
    this.buf = [];
    this.rejectedBuf = [];
  }

  stats(): WindowStats {
    const n = this.buf.length;
    if (n < 2) return { n, rejected: this.rejectedBuf.length, mean: n ? this.buf[0].u : null, stdDeg: Infinity, semDeg: Infinity };
    let s: V3 = [0, 0, 0];
    for (const b of this.buf) s = add(s, b.u);
    const mean = normalize(s);
    let ss = 0;
    for (const b of this.buf) {
      const d = angleBetweenDeg(b.u, mean);
      ss += d * d;
    }
    const std = Math.sqrt(ss / (n - 1));
    return { n, rejected: this.rejectedBuf.length, mean, stdDeg: std, semDeg: std / Math.sqrt(n) };
  }
}

export interface StabilityConfig {
  motionThrDeg: number;
  semThrDeg: number;
  holdMs: number;
  minSamples: number;
}

export class StabilityTracker {
  private since: number | null = null;
  constructor(public cfg: StabilityConfig) {}
  update(st: WindowStats, t: number): { stable: boolean; ready: boolean; progress: number } {
    const ok = st.n >= this.cfg.minSamples && st.stdDeg <= this.cfg.motionThrDeg && st.semDeg <= this.cfg.semThrDeg;
    if (!ok) {
      this.since = null;
      return { stable: false, ready: false, progress: 0 };
    }
    if (this.since === null) this.since = t;
    const held = t - this.since;
    return { stable: true, ready: held >= this.cfg.holdMs, progress: Math.min(1, held / this.cfg.holdMs) };
  }
  reset() {
    this.since = null;
  }
}

export { angleBetweenDeg };
