// 예전 계산(§26 이전)으로 합격이 된 가파른 블록 측정을 새 계산으로 확인. 원래 결과는 바꾸지 않고 표시만 한다
import { getPiece, getMeasurement, listAllMeasurements, markRecheck, piecePath } from '../db/repo';
import type { Measurement, StoredResult } from '../db/types';
import { app } from './state';
import { evaluateFor } from './screens/measure';

/** 원자료 없이 되살린 기록: 앞뒤·좌우 수정각을 합치면 두 면의 실제 각도가 나온다 */
export function importedTheta(r: StoredResult): number | undefined {
  const t = Math.hypot(r.cRootDeg, r.cTwistDeg);
  return Number.isFinite(t) ? t : undefined;
}

export async function recheckOldResults(): Promise<number> {
  let n = 0;
  for (const m of await listAllMeasurements()) {
    const r = m.result;
    if (!r?.pass || m.recheck || r.heading?.known !== true || r.calc === 2) continue;
    if (m.imported) {
      if (r.alphaTgtDeg <= app.settings.alphaWarnDeg) continue;
      const t = importedTheta(r);
      if (t === undefined || t + (r.errBoundDeg ?? 0) <= r.tolAngleDeg) continue;
      await markRecheck(m.id, { thetaDeg: t, thetaHiDeg: t + (r.errBoundDeg ?? 0), reason: 'CALC', at: Date.now() }); n++;
      continue;
    }
    if (r.alphaRefDeg <= app.settings.alphaWarnDeg || !m.refMeasurementId) continue;
    const [p, ref] = [await getPiece(m.pieceId), await getMeasurement(m.refMeasurementId)];
    if (!p?.root || !ref) continue;
    const e = evaluateFor(p, ref, m.uPiece, m.heading, p.bracketType, r.tolAngleDeg);
    // 잴 때 방향 확인이 안 된 휴대폰이었으면 (그 뒤 확인했더라도) 값과 상관없이 다시 확인
    const unverified = m.qualityFlags.includes('GYRO_UNCHECKED');
    const hi = e.thetaHiDeg ?? e.thetaDeg;
    if (!unverified && hi <= r.tolAngleDeg) continue;
    await markRecheck(m.id, { thetaDeg: e.thetaDeg, thetaHiDeg: hi, reason: hi > r.tolAngleDeg ? 'CALC' : 'GYRO', at: Date.now() }); n++;
  }
  return n;
}

/** 아직 다시 재지 않은 재확인 대상 (PIECE의 마지막 측정이 그 기록일 때만) */
export async function pendingRechecks(): Promise<{ m: Measurement; label: string }[]> {
  const last = new Map<string, Measurement>();
  for (const m of await listAllMeasurements()) if (m.result && (last.get(m.pieceId)?.createdAt ?? 0) < m.createdAt) last.set(m.pieceId, m);
  const out: { m: Measurement; label: string }[] = [];
  for (const m of last.values()) {
    if (!m.recheck) continue;
    const p = await getPiece(m.pieceId);
    if (!p) continue;
    const pp = await piecePath(p);
    out.push({ m, label: `${pp.block.blockNo} ${p.pieceNo}` });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, 'ko', { numeric: true }));
}
