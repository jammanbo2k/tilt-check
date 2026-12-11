// §19 방향 앵커: 기준 재측정 없이 방향 이어받기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorsFrom, resolveHeading } from '../src/sensor/anchors';
import { DEFAULT_HEADING_MODEL as M, HeadingSnap } from '../src/sensor/heading';
import type { Measurement } from '../src/db/types';

const snap = (chain: string, yaw: number, acc = 0, turn = 0): HeadingSnap => ({ chain, yawDeg: yaw, turnDeg: turn, accDeg: acc, gyro: 'OK', t: 0 });
const meas = (o: Partial<Measurement>): Measurement => ({ id: 'x', pieceId: 'p', kind: 'TARGET_INITIAL', points: [], uPiece: [0, 0, 1], alphaDeg: 0, deviceId: 'd', mountProfile: '', alignCode: 'LEFT', qualityFlags: [], checklist: {}, inspector: '', createdAt: 0, syncState: 'PENDING', ...o } as Measurement);
const ref = meas({ id: 'R1', pieceId: 'REF', kind: 'REF', heading: snap('s-1', 10) });
const t1 = meas({ id: 'M1', pieceId: 'T1', refMeasurementId: 'R1', heading: snap('s-1', 74, 0.6), result: { heading: { known: true, dPsiDeg: 64, uncDeg: 0.8, source: 'CHAIN' } } as any });

test('구간이 이어져 있으면 기준에서 자이로로 (CHAIN)', () => {
  const set = anchorsFrom(ref, 'T1', [ref], [t1]);
  const hd = resolveHeading(set, snap('s-1', 75, 0.7), M);
  assert.equal(hd.known, true);
  assert.equal(hd.source, 'CHAIN');
  assert.ok(Math.abs(hd.dPsiDeg - 65) < 1e-9);
});

test('끊긴 뒤 같은 PIECE 재측정 → 이전 측정 방향 (PIECE, 기준 재측정 불필요)', () => {
  const set = anchorsFrom(ref, 'T1', [ref], [t1]);
  const hd = resolveHeading(set, snap('s-2', -33), M);
  assert.equal(hd.known, true);
  assert.equal(hd.source, 'PIECE');
  assert.equal(hd.dPsiDeg, 64);
  assert.ok(Math.abs(hd.uncDeg - Math.hypot(0.8, M.placeDeg, M.bracketYawDeg)) < 1e-9);
});

test('끊긴 뒤 다른 PIECE에서 방향 다시 잡고 이동 → ANCHOR', () => {
  // T1 을 새 구간 s-2 에서 다시 잼 (방향은 PIECE 로 알게 됨) → 같은 구간으로 T2 측정
  const t1b = meas({ id: 'M2', pieceId: 'T1', refMeasurementId: 'R1', heading: snap('s-2', 20, 0.1), result: { heading: { known: true, dPsiDeg: 64, uncDeg: 2.3, source: 'PIECE' } } as any });
  const set = anchorsFrom(ref, 'T2', [ref], [t1, t1b]);
  const hd = resolveHeading(set, snap('s-2', -74, 0.6), M);
  assert.equal(hd.known, true);
  assert.equal(hd.source, 'ANCHOR');
  assert.equal(hd.anchorId, 'M2');
  assert.ok(Math.abs(hd.dPsiDeg - (64 - 94)) < 1e-9);
});

test('새 PIECE인데 방향을 아는 측정과 이어지지 않으면 모름', () => {
  const set = anchorsFrom(ref, 'T2', [ref], [t1]);
  const hd = resolveHeading(set, snap('s-3', 0), M);
  assert.equal(hd.known, false);
  assert.equal(hd.reason, 'LOST');
});

test('기준을 다시 잰 뒤에도 이전 기준과 같은 구간이면 놓는 오차만 더해 이어감', () => {
  const ref2 = meas({ id: 'R2', pieceId: 'REF', kind: 'REF_RECHECK', heading: snap('s-9', 0) });
  const set = anchorsFrom(ref2, 'T2', [ref, ref2], []);
  const hd = resolveHeading(set, snap('s-1', 40, 0.3), M);
  assert.equal(hd.known, true);
  assert.ok(Math.abs(hd.dPsiDeg - 30) < 1e-9);
  assert.ok(hd.uncDeg >= M.placeDeg);
});

test('자이로 값과 이전 측정 값이 크게 다르면 위치 확인 표시', () => {
  const set = anchorsFrom(ref, 'T1', [ref], [t1]);
  const hd = resolveHeading(set, snap('s-1', 10 + 64 + 25, 0.7), M); // 표준 위치보다 25° 돌아감
  assert.equal(hd.source, 'CHAIN');
  assert.ok(hd.mismatchDeg !== undefined && hd.mismatchDeg > 20);
});
