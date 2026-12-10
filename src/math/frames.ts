// 디바이스 좌표 ↔ PIECE 좌표 변환 (코너 정렬 규칙)
//
// PIECE 좌표 (오른손): Z = 측정면 바깥 법선(= normal 부재 방향)
//                     Y = 휴대폰에서 normal 부재 쪽을 향하는 방향
//                     X = Y × Z
// alignCode = normal 부재 측면에 밀착하는 휴대폰의 변
import { V3 } from './vec';

export type AlignCode = 'TOP' | 'RIGHT' | 'BOTTOM' | 'LEFT';
export const ALIGN_CODES: AlignCode[] = ['TOP', 'RIGHT', 'BOTTOM', 'LEFT'];

/** 디바이스 좌표 벡터 → PIECE 좌표 벡터 */
export function deviceToPiece(u: V3, code: AlignCode): V3 {
  const [x, y, z] = u;
  switch (code) {
    case 'TOP': // Y = dy, X = dx
      return [x, y, z];
    case 'RIGHT': // Y = dx, X = dx×... = -dy
      return [-y, x, z];
    case 'BOTTOM': // Y = -dy, X = -dx
      return [-x, -y, z];
    case 'LEFT': // Y = -dx, X = dy
      return [y, -x, z];
  }
}

/** PIECE 좌표 벡터 → 디바이스 좌표 벡터 (역변환) */
export function pieceToDevice(p: V3, code: AlignCode): V3 {
  const [X, Y, Z] = p;
  switch (code) {
    case 'TOP':
      return [X, Y, Z];
    case 'RIGHT':
      return [Y, -X, Z];
    case 'BOTTOM':
      return [-X, -Y, Z];
    case 'LEFT':
      return [-Y, X, Z];
  }
}

export const ALIGN_LABEL: Record<AlignCode, string> = {
  TOP: '휴대폰 윗변',
  RIGHT: '휴대폰 오른쪽 변',
  BOTTOM: '휴대폰 아랫변',
  LEFT: '휴대폰 왼쪽 변',
};
