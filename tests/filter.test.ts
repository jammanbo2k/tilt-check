import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SampleWindow, StabilityTracker } from '../src/sensor/filter';
import { V3, normalize, scale } from '../src/math/vec';

const g0 = 9.80665;
const noisy = (u: V3, sd: number, mag = g0): V3 => scale(normalize([u[0] + gauss() * sd, u[1] + gauss() * sd, u[2] + gauss() * sd]), mag);
function gauss() { let a = 0, b = 0; while (!a) a = Math.random(); while (!b) b = Math.random(); return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b); }

test('운동 샘플(|a| ±2% 초과)은 평균에서 제외', () => {
  const w = new SampleWindow(2000, g0, 0.02);
  for (let i = 0; i < 100; i++) w.push(noisy([0, 0, 1], 0.001), i * 16);
  for (let i = 0; i < 20; i++) w.push(scale([0.3, 0, 1], g0 * 1.2), 1600 + i);
  const st = w.stats();
  assert.equal(st.rejected, 20);
  assert.ok(st.mean![2] > 0.9999);
});

test('정지 + 잡음 0.1°: 안정 판정(SEM 기준)에 1.5초 후 도달', () => {
  const w = new SampleWindow(2000, g0, 0.02);
  const tr = new StabilityTracker({ motionThrDeg: 0.5, semThrDeg: 0.02, holdMs: 1500, minSamples: 20 });
  let readyAt = -1;
  for (let i = 0; i < 400; i++) {
    const t = i * 16;
    w.push(noisy(normalize([0.1, 0.2, 1]), 0.1 * Math.PI / 180), t);
    const r = tr.update(w.stats(), t);
    if (r.ready && readyAt < 0) readyAt = t;
  }
  assert.ok(readyAt > 1500 && readyAt < 4500, `readyAt ${readyAt}`);
});

test('움직이는 중에는 안정 판정되지 않음', () => {
  const w = new SampleWindow(2000, g0, 0.02);
  const tr = new StabilityTracker({ motionThrDeg: 0.5, semThrDeg: 0.02, holdMs: 1500, minSamples: 20 });
  let ever = false;
  for (let i = 0; i < 300; i++) {
    const t = i * 16;
    const ang = Math.sin(i / 10) * 0.05; // ±2.9° 흔들림
    w.push(scale(normalize([ang, 0, 1]), g0), t);
    ever ||= tr.update(w.stats(), t).stable;
  }
  assert.equal(ever, false);
});
