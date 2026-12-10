// 휴대폰 장착 오프셋(카메라·케이스 돌출부, 센서 실장오차) 반전법 보정
//
// 모델: u_D = M · u_B
//   u_B : 휴대폰 '뒷면 접촉 기준' 좌표계에서 본 연직 상방 단위벡터
//   u_D : 센서(디바이스) 좌표계에서 측정된 값
//   M   : 미소 회전(오프셋). z 둘레 성분은 이 방법으로 관측 불가하며 무시한다.
//
// 같은 자리에서 법선 둘레로 180°(또는 90° 간격 4방향) 돌려 잰 값의 합은
//   Σ Rz(kπ/2) u_B ∝ ẑ  이므로  M·ẑ ∝ Σ u_Dk  (근사 없이 정확)
// 따라서 v = normalize(Σ u_Dk) 가 곧 오프셋 방향이다.
import { V3, M3, RAD, DEG, normalize, add, matVec, transpose, rotFromTo, angleBetweenDeg } from './vec';

export interface CalibrationResult {
  ox: number; // deg, atan2(vx, vz)
  oy: number; // deg, atan2(vy, vz)
  residualDeg?: number; // 4방향일 때만: 보정 후 기울기 크기의 편차
  method: '2POS' | '4POS';
}

/** 기울기 성분 [deg] : tx = atan2(ux,uz), ty = atan2(uy,uz) */
export function tiltComponents(u: V3): { tx: number; ty: number } {
  return { tx: Math.atan2(u[0], u[2]) * RAD, ty: Math.atan2(u[1], u[2]) * RAD };
}

export function computeOffset(readings: V3[]): CalibrationResult {
  if (readings.length !== 2 && readings.length !== 4) throw new Error('readings must be 2 or 4');
  let s: V3 = [0, 0, 0];
  for (const r of readings) s = add(s, normalize(r));
  const v = normalize(s);
  const ox = Math.atan2(v[0], v[2]) * RAD;
  const oy = Math.atan2(v[1], v[2]) * RAD;
  const res: CalibrationResult = { ox, oy, method: readings.length === 2 ? '2POS' : '4POS' };
  if (readings.length === 4) {
    const M = offsetMatrix(ox, oy);
    const tilts = readings.map((r) => angleBetweenDeg(matVec(transpose(M), normalize(r)), [0, 0, 1]));
    res.residualDeg = Math.max(...tilts) - Math.min(...tilts);
  }
  return res;
}

/** 오프셋 (ox, oy)[deg] → 회전행렬 M (ẑ 를 오프셋 방향으로 보내는 최소 회전) */
export function offsetMatrix(ox: number, oy: number): M3 {
  const v = normalize([Math.tan(ox * DEG), Math.tan(oy * DEG), 1]);
  return rotFromTo([0, 0, 1], v);
}

/** 측정값에 보정 적용: u_B = Mᵀ u_D */
export function applyCalibration(uD: V3, cal: { ox: number; oy: number } | null | undefined): V3 {
  const u = normalize(uD);
  if (!cal) return u;
  return normalize(matVec(transpose(offsetMatrix(cal.ox, cal.oy)), u));
}
