// 휴대폰 정렬 / 루트변 픽토그램 (SVG 문자열)
import type { AlignCode } from '../math/frames';
import type { RootEdge } from '../math/compare';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function phone(cx: number, cy: number, rot: number, touchColor = '#e4572e'): string {
  // 기본: 세로 40x80, 위쪽에 카메라 점·▲ 표시, 윗변을 강조색으로
  return `<g transform="translate(${cx} ${cy}) rotate(${rot})">
    <rect x="-20" y="-40" width="40" height="80" rx="6" fill="#1d2433" stroke="#000" stroke-width="2"/>
    <rect x="-16" y="-32" width="32" height="62" rx="2" fill="#7fb3ff"/>
    <circle cx="0" cy="-36" r="2" fill="#fff"/>
    <path d="M0 -24 L8 -12 L-8 -12 Z" fill="#1d2433"/>
    <text x="0" y="6" font-size="10" text-anchor="middle" fill="#1d2433" font-weight="700">위</text>
    <line x1="-20" y1="-40" x2="20" y2="-40" stroke="${touchColor}" stroke-width="0" />
  </g>`;
}

const ALIGN_ROT: Record<AlignCode, number> = { TOP: 0, RIGHT: -90, BOTTOM: 180, LEFT: 90 };

/** 정렬 픽토그램: normal 부재 밑동(위쪽 막대)에 휴대폰의 지정 변을 밀착 */
export function alignPicto(code: AlignCode, size = 220): string {
  const barY = 46;
  const half = code === 'TOP' || code === 'BOTTOM' ? 40 : 20;
  const cy = barY + 8 + half;
  return `<svg viewBox="0 0 220 190" width="${size}" height="${(size * 190) / 220}" role="img" aria-label="휴대폰 정렬 방법">
    <rect x="10" y="20" width="200" height="160" rx="4" fill="#f4f1e8" stroke="#444" stroke-width="2"/>
    <text x="200" y="174" font-size="11" text-anchor="end" fill="#555">측정면</text>
    <rect x="20" y="${barY - 8}" width="180" height="16" fill="#555"/>
    <text x="110" y="${barY - 12}" font-size="12" text-anchor="middle" font-weight="700" fill="#222">normal 부재 (밑동)</text>
    ${phone(110, cy, ALIGN_ROT[code])}
    <line x1="${110 - (half === 40 ? 20 : 40)}" y1="${barY + 9}" x2="${110 + (half === 40 ? 20 : 40)}" y2="${barY + 9}" stroke="#e4572e" stroke-width="5" stroke-linecap="round"/>
    <text x="110" y="${cy + half + 16}" font-size="11" text-anchor="middle" fill="#e4572e" font-weight="700">빨간 변을 밀착</text>
  </svg>`;
}

/** 루트변 픽토그램 */
export function rootPicto(edge: RootEdge, opts: { align?: AlignCode; labelPlus?: string; labelMinus?: string; customHAngleDeg?: number; size?: number } = {}): string {
  const size = opts.size ?? 240;
  const x0 = 30, y0 = 30, w = 180, hgt = 140;
  const L = { x0, y0, x1: x0 + w, y1: y0 + hgt };
  // 루트변 좌표 (SVG) 및 +r 끝
  let a: [number, number], b: [number, number]; // a = -r 끝, b = +r 끝
  let hatchSide: [number, number];
  switch (edge) {
    case 'Y-': a = [L.x0, L.y1]; b = [L.x1, L.y1]; hatchSide = [0, 1]; break;
    case 'Y+': a = [L.x1, L.y0]; b = [L.x0, L.y0]; hatchSide = [0, -1]; break;
    case 'X-': a = [L.x0, L.y0]; b = [L.x0, L.y1]; hatchSide = [-1, 0]; break;
    case 'X+': a = [L.x1, L.y1]; b = [L.x1, L.y0]; hatchSide = [1, 0]; break;
    default: {
      const ang = ((opts.customHAngleDeg ?? 90) * Math.PI) / 180;
      const hx = Math.cos(ang), hy = -Math.sin(ang); // SVG y 반전
      const cx = 120, cy = 100;
      const bx = cx - hx * 70, by = cy - hy * 70; // 루트 중심 (h 반대쪽)
      const rx = hy, ry = -hx; // r = h × Z (SVG 좌표에서)
      a = [bx - rx * 80, by - ry * 80]; b = [bx + rx * 80, by + ry * 80];
      hatchSide = [-hx, -hy];
    }
  }
  const hs = Array.from({ length: 9 }, (_, i) => {
    const t = (i + 0.5) / 9;
    const px = a[0] + (b[0] - a[0]) * t, py = a[1] + (b[1] - a[1]) * t;
    return `<line x1="${px}" y1="${py}" x2="${px + hatchSide[0] * 12 - (b[1] - a[1]) * 0.03}" y2="${py + hatchSide[1] * 12 + (b[0] - a[0]) * 0.03}" stroke="#2a6fbf" stroke-width="2"/>`;
  }).join('');
  const lp = esc(opts.labelPlus || '+ 끝');
  const lm = esc(opts.labelMinus || '− 끝');
  const align = opts.align ?? 'TOP';
  const half = align === 'TOP' || align === 'BOTTOM' ? 40 : 20;
  return `<svg viewBox="0 0 240 200" width="${size}" height="${(size * 200) / 240}" role="img" aria-label="루트변 위치">
    <rect x="${x0}" y="${y0}" width="${w}" height="${hgt}" fill="#f4f1e8" stroke="#444" stroke-width="2"/>
    <rect x="45" y="58" width="150" height="12" fill="#666"/>
    <text x="120" y="54" font-size="10" text-anchor="middle" fill="#333">normal 부재</text>
    <g opacity="0.45">${phone(120, 72 + half, ALIGN_ROT[align])}</g>
    ${hs}
    <line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#2a6fbf" stroke-width="7" stroke-linecap="round"/>
    <circle cx="${b[0]}" cy="${b[1]}" r="7" fill="#e4572e" stroke="#fff" stroke-width="2"/>
    <circle cx="${a[0]}" cy="${a[1]}" r="6" fill="#fff" stroke="#2a6fbf" stroke-width="3"/>
    <text x="${b[0] + (b[0] > 120 ? 2 : -2)}" y="${b[1] + (b[1] > 100 ? 24 : -12)}" font-size="12" font-weight="700" fill="#e4572e" text-anchor="${b[0] > 120 ? 'end' : 'start'}">${lp}</text>
    <text x="${a[0] + (a[0] > 120 ? 2 : -2)}" y="${a[1] + (a[1] > 100 ? 24 : -12)}" font-size="12" font-weight="700" fill="#2a6fbf" text-anchor="${a[0] > 120 ? 'end' : 'start'}">${lm}</text>
    <text x="120" y="${edge === 'Y+' ? 196 : 22}" font-size="11" text-anchor="middle" fill="#2a6fbf" font-weight="700">파란 굵은 선 = 루트선 (외판 접촉)</text>
  </svg>`;
}
