// 방향 기준점(앵커) — 기준 재측정 없이 방향을 이어받기 (§19)
//
// 휴대폰은 늘 표준 위치에 놓인다: 기준 부재는 FRAME에, 타워 브라켓은 ② 수직판에 같은 변을 붙인다.
// 그래서 '같은 부재에 다시 놓은 휴대폰'의 방위는 처음 놓았을 때와 같다(놓는 오차 정도).
// 방향(기준 대비 Δψ)을 이미 아는 측정은 모두 앵커가 된다.
//   1) 앵커와 같은 자이로 구간이면: Δψ = Δψ_앵커 + (지금 방위 − 앵커 방위)        ← 놓는 오차 없음
//   2) 같은 PIECE의 이전 측정이면 자이로 없이: Δψ = Δψ_앵커 (표준 위치 가정)  ← 놓는 오차 + 브라켓 회전
// 가장 불확실성이 작은 후보를 쓴다. 서로 독립인 오차(앵커 자체·자이로 구간·놓는 오차·브라켓 회전)는
// 제곱합의 제곱근으로 합친다 (각 항은 한계값).
import type { Measurement } from '../db/types';
import { HeadingSnap, HeadingDelta, HeadingModel, headingDelta, wrap180, HeadingLossReason } from './heading';

export interface Anchor {
  kind: 'REF' | 'TARGET';
  measId: string;
  pieceId: string;
  refMeasId?: string; // TARGET: 그때 비교한 기준 측정
  snap: HeadingSnap;
  dPsiDeg: number; // 이 놓임의 기준 놓임 대비 방위 (REF = 0)
  uncDeg: number;
}

export interface AnchorSet {
  curRefId: string;
  pieceId: string; // 지금 재는 PIECE
  list: Anchor[];
}

/** 측정 기록에서 앵커 목록 만들기 */
export function anchorsFrom(curRef: Measurement, pieceId: string, refMeasurements: Measurement[], targetMeasurements: Measurement[]): AnchorSet {
  const list: Anchor[] = [];
  for (const m of refMeasurements) if (m.heading) list.push({ kind: 'REF', measId: m.id, pieceId: m.pieceId, snap: m.heading, dPsiDeg: 0, uncDeg: 0 });
  for (const m of targetMeasurements) {
    const hd = m.result?.heading;
    if (!m.heading || !hd?.known) continue;
    list.push({ kind: 'TARGET', measId: m.id, pieceId: m.pieceId, refMeasId: m.refMeasurementId, snap: m.heading, dPsiDeg: hd.dPsiDeg, uncDeg: hd.uncDeg });
  }
  return { curRefId: curRef.id, pieceId, list };
}

/** 지금 스냅샷의 기준 대비 방위 */
export function resolveHeading(set: AnchorSet, snap: HeadingSnap | undefined, m: HeadingModel): HeadingDelta {
  const cur = set.list.find((a) => a.measId === set.curRefId);
  // 기본: 지금 기준에서 자이로로 (끊겼으면 이유가 여기서 나옴)
  let best: HeadingDelta = cur ? headingDelta(cur.snap, snap, m) : { known: false, dPsiDeg: 0, uncDeg: 180, reason: 'NO_SNAP' as HeadingLossReason };
  if (best.known) best = { ...best, source: 'CHAIN', anchorId: cur!.measId };
  let bestChain: HeadingDelta | null = best.known ? best : null;
  let bestPiece: HeadingDelta | null = null;
  const rss = (...x: number[]) => Math.sqrt(x.reduce((t, v) => t + v * v, 0));
  const refPenalty = (a: Anchor) => (a.kind === 'REF' ? (a.measId === set.curRefId ? 0 : m.placeDeg) : a.refMeasId === set.curRefId ? 0 : m.placeDeg);
  for (const a of set.list) {
    // 1) 자이로 구간이 이어진 앵커
    // (지금 기준과 같은 구간의 앵커는 기준에서 바로 잇는 것과 같은 정보라 건너뜀)
    if (snap && a.measId !== set.curRefId && !(cur && a.snap.chain === cur.snap.chain)) {
      const hd = headingDelta(a.snap, snap, m);
      if (hd.known) {
        const c: HeadingDelta = { known: true, dPsiDeg: wrap180(a.dPsiDeg + hd.dPsiDeg), uncDeg: rss(a.uncDeg, hd.uncDeg, refPenalty(a)), source: a.kind === 'REF' ? 'CHAIN' : 'ANCHOR', anchorId: a.measId };
        if (!bestChain || c.uncDeg < bestChain.uncDeg) bestChain = c;
      }
    }
    // 2) 같은 PIECE 이전 측정 — 자이로 없이 표준 위치로
    if (a.kind === 'TARGET' && a.pieceId === set.pieceId) {
      const c: HeadingDelta = { known: true, dPsiDeg: a.dPsiDeg, uncDeg: rss(a.uncDeg, m.placeDeg, m.bracketYawDeg, refPenalty(a)), source: 'PIECE', anchorId: a.measId };
      if (!bestPiece || c.uncDeg < bestPiece.uncDeg) bestPiece = c;
    }
  }
  const pick = [bestChain, bestPiece].filter((x): x is HeadingDelta => !!x && x.known && x.uncDeg < 90).sort((x, y) => x.uncDeg - y.uncDeg)[0];
  if (!pick) return best; // 끊김 (이유 포함)
  const out: HeadingDelta = { ...pick };
  // 자이로 값과 표준 위치 값이 크게 다르면 휴대폰 위치를 확인하게 한다
  if (bestChain && bestPiece) {
    const d = Math.abs(wrap180(bestChain.dPsiDeg - bestPiece.dPsiDeg));
    if (d > Math.max(4, 2 * (bestChain.uncDeg + bestPiece.uncDeg))) out.mismatchDeg = d;
  }
  return out;
}

export const HEADING_SOURCE_LABEL: Record<NonNullable<HeadingDelta['source']>, string> = {
  CHAIN: '기준에서 자이로로 이어받음',
  ANCHOR: '방향을 아는 다른 측정에서 자이로로 이어받음',
  PIECE: '이 PIECE 이전 측정에서 (표준 위치 가정)',
};
