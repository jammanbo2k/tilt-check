// 센서 허브: 소스 선택, 축 부호 적용, 구독자 분배
import { V3, scale, norm } from '../math/vec';
import { DeviceMotionSource, SimulatorSource, SensorSource, requestMotionPermission } from './source';
import { HeadingTracker } from './heading';

type Sub = (a: V3, t: number) => void;

class SensorHub {
  source: SensorSource | null = null;
  axisSign: 1 | -1 = 1;
  running = false;
  lastSampleAt = 0;
  last: V3 | null = null;
  lastGyro: V3 | null = null;
  g0 = 9.80665;
  /** 자이로 방향 추적 (센서가 켜져 있는 동안 계속) */
  readonly heading = new HeadingTracker();
  private subs = new Set<Sub>();

  get isSim() {
    if (new URLSearchParams(location.search).get('sim') === '1') return true;
    try { return localStorage.getItem('tiltcheck.sim') === '1'; } catch { return false; }
  }
  setSim(on: boolean) {
    try { on ? localStorage.setItem('tiltcheck.sim', '1') : localStorage.removeItem('tiltcheck.sim'); } catch { /* noop */ }
  }

  /** 사용자 제스처(버튼 탭) 안에서 호출할 것 */
  async start(): Promise<void> {
    if (this.running) return;
    if (!this.isSim) {
      const p = await requestMotionPermission();
      if (p === 'denied') throw new Error('센서 권한이 거부되었습니다. 브라우저 설정에서 동작 및 방향 접근을 허용하세요.');
    }
    this.source = this.isSim ? new SimulatorSource() : new DeviceMotionSource();
    this.source.onSample((a, t, w) => {
      const v = this.axisSign === 1 ? a : scale(a, -1);
      this.last = v;
      this.lastGyro = w;
      this.lastSampleAt = t;
      const m = norm(v);
      if (m > 0) this.heading.update([v[0] / m, v[1] / m, v[2] / m], m / this.g0, w, t);
      for (const s of this.subs) s(v, t);
    });
    this.source.onOrientation((R, t) => this.heading.os.update(R, t));
    // 화면이 꺼지거나 다른 앱으로 가면 방향 추적이 끊긴다
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.heading.breakChain('HIDDEN'); });
    await this.source.start();
    this.running = true;
  }

  stop() {
    this.source?.stop();
    this.running = false;
    this.heading.breakChain('STOP');
  }

  /** 축 부호를 바꾸면 자세 추적을 새로 시작 */
  setAxisSign(sign: 1 | -1) {
    if (sign !== this.axisSign) this.heading.breakChain('AXIS');
    this.axisSign = sign;
  }

  subscribe(fn: Sub): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  /** 샘플이 실제로 들어오는지 (권한은 있는데 이벤트가 안 오는 기기 대비) */
  async waitForSamples(ms = 1500): Promise<boolean> {
    const t0 = performance.now();
    while (performance.now() - t0 < ms) {
      if (this.lastSampleAt > t0) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return this.lastSampleAt > t0;
  }
}

export const sensors = new SensorHub();
