// 판정 3단 표시 (합격 / 수정 필요 / 판정 불가) — §16
import { fmt } from './dom';
import type { StoredResult } from '../db/types';

export type Verdict = 'PASS' | 'FAIL' | 'UNDET';
export const verdictOf = (r: StoredResult): Verdict => (r.pass ? 'PASS' : r.undetermined ? 'UNDET' : 'FAIL');
export const VERDICT_LABEL: Record<Verdict, string> = { PASS: '합격', FAIL: '수정 필요', UNDET: '판정 불가' };
export const VERDICT_ICO: Record<Verdict, string> = { PASS: '✓', FAIL: '!', UNDET: '?' };
/** res-ico 클래스 */
export const VERDICT_CLS: Record<Verdict, string> = { PASS: 'p', FAIL: 'f', UNDET: 'u' };
/** badge 종류 */
export const VERDICT_BADGE: Record<Verdict, 'ok' | 'err' | 'warn'> = { PASS: 'ok', FAIL: 'err', UNDET: 'warn' };

/** θ 표시: 방위를 모르면 범위, 오차 한계가 있으면 ± */
export function thetaText(r: StoredResult, d = 2): string {
  if (r.headingKnown === false && r.thetaLoDeg !== undefined) return `${fmt(r.thetaLoDeg, d)}~${fmt(r.thetaHiDeg!, d)}°`;
  if (r.errBoundDeg !== undefined && r.errBoundDeg >= 0.005) return `${fmt(r.thetaDeg, d)}° ±${fmt(r.errBoundDeg, d)}`;
  return `${fmt(r.thetaDeg, d)}°`;
}
