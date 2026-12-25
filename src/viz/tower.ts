// 브라켓 위 휴대폰 배치 (§17) — 회사 표준 정렬(밀착 변)과 루트변에서 계산
//
// 평면 좌표 (a, b) [mm]: a = 루트를 따라(+r), b = 루트에서 바깥쪽으로(+h).
//   루트(외판 접합) b = 0,  ② 수직판 a = 0 (b: 0 → 바깥쪽 끝),  ③ 브라켓 b = H/2.
// r × h = 위(+z) 이므로, 외판을 위에 둔 평면도에서 +a 는 화면 왼쪽이다.
//
// 휴대폰 밀착 방향(PIECE +Y)이 루트와 나란하면(±a) 닿는 부재는 ② 수직판,
// 루트와 직각이면(±b) ③ 브라켓. ② 에 붙일 때는 바깥쪽 칸(③보다 바깥)에 놓는다 (현장 확인).
import type { AlignCode } from '../math/frames';
import { deviceToPiece } from '../math/frames';
import { rootFrame, type RootEdge } from '../math/compare';

export type P2 = [number, number];
export interface TowerPlacement {
  member: 'WEB' | 'BRACKET'; // ② 수직판 / ③ 브라켓
  quadrant: 'OUTER' | 'INNER'; // ③ 보다 바깥쪽 칸 / 외판 쪽 칸
  c: P2; // 휴대폰 중심
  u: P2; // 휴대폰 +x (오른쪽) 단위벡터
  v: P2; // 휴대폰 +y (머리) 단위벡터
  touch: P2; // 휴대폰 → 닿는 부재 단위벡터
  side: 1 | -1; // ② 기준 휴대폰이 있는 쪽 (a 부호)
  head: 'SHELL' | 'OUT' | 'PLUS' | 'MINUS'; // 머리가 향하는 곳: 외판 / 바깥쪽 / +r 끝 / −r 끝
}

export const PHONE_HALF_W = 36;
export const PHONE_HALF_L = 76;
export const TOWER_T = 10;

const plan = (v: [number, number, number], r: [number, number, number], h: [number, number, number]): P2 => [
  v[0] * r[0] + v[1] * r[1] + v[2] * r[2],
  v[0] * h[0] + v[1] * h[1] + v[2] * h[2],
];

export function towerPlacement(align: AlignCode, edge: RootEdge, L = 400, H = 400, customHAngleDeg?: number): TowerPlacement {
  const { r, h } = rootFrame(edge, customHAngleDeg);
  const hb = H / 2, T = TOWER_T, gap = 4;
  const touch = plan([0, 1, 0], r, h);
  const u = plan(deviceToPiece([1, 0, 0], align), r, h);
  const v = plan(deviceToPiece([0, 1, 0], align), r, h);
  const extA = Math.abs(u[0]) * PHONE_HALF_W + Math.abs(v[0]) * PHONE_HALF_L;
  const extB = Math.abs(u[1]) * PHONE_HALF_W + Math.abs(v[1]) * PHONE_HALF_L;
  let member: TowerPlacement['member'], quadrant: TowerPlacement['quadrant'], c: P2;
  if (Math.abs(touch[1]) > Math.abs(touch[0])) {
    // ③ 브라켓에 밀착: 부재가 외판 쪽(−b)이면 바깥쪽 칸, 바깥쪽(+b)이면 외판 쪽 칸
    member = 'BRACKET';
    quadrant = touch[1] < 0 ? 'OUTER' : 'INNER';
    const b = quadrant === 'OUTER' ? hb + T / 2 + gap + extB : hb - T / 2 - gap - extB;
    c = [extA + 14, b];
  } else {
    // ② 수직판에 밀착: 바깥쪽 칸, ③ 에서 조금 띄움
    member = 'WEB';
    quadrant = 'OUTER';
    c = [-Math.sign(touch[0]) * (T / 2 + gap + extA), hb + T / 2 + 14 + extB];
  }
  const head: TowerPlacement['head'] = Math.abs(v[1]) >= Math.abs(v[0]) ? (v[1] < 0 ? 'SHELL' : 'OUT') : v[0] > 0 ? 'PLUS' : 'MINUS';
  return { member, quadrant, c, u, v, touch, side: c[0] >= 0 ? 1 : -1, head };
}

export const MEMBER_NAME: Record<TowerPlacement['member'], string> = { WEB: '② 수직판', BRACKET: '③ 브라켓' };

/** 배치 안내 문구 (제목, 본문 앞·뒤 — 가운데에 빨간 밀착 변 이름이 들어감) */
export function placementText(pl: TowerPlacement, labels?: { labelPlus: string; labelMinus: string }): { title: string; before: string; after: string; short: string; join: string; headTxt: string } {
  const where = pl.quadrant === 'OUTER' ? '바깥쪽 칸' : '외판 쪽 칸';
  const headTxt = pl.head === 'SHELL' ? '외판 쪽' : pl.head === 'OUT' ? '바깥쪽' : `${pl.head === 'PLUS' ? labels?.labelPlus ?? '+r' : labels?.labelMinus ?? '−r'} 끝 쪽`;
  if (pl.member === 'WEB')
    return {
      title: `① 수평판의 ${where}에 놓으세요`,
      join: '을 ② 수직판에 붙이세요.', headTxt,
      before: `③ 브라켓보다 바깥쪽, ② 수직판 바로 옆에 놓고 `,
      after: `을 ② 수직판에 붙이세요. 휴대폰 머리는 ${headTxt}을 향합니다. 놓은 뒤 「측정」을 누르고 손을 떼세요.`,
      short: `${where} · ② 수직판에 밀착 · 머리는 ${headTxt}`,
    };
  return {
    title: `① 수평판의 ${where}에 놓으세요`,
    join: '을 ③ 브라켓에 붙이세요.', headTxt,
    before: pl.quadrant === 'OUTER' ? '외판 반대쪽 칸, ② 수직판 옆에 놓고 ' : '외판과 ③ 브라켓 사이 칸, ② 수직판 옆에 놓고 ',
    after: `을 ③ 브라켓에 붙이세요. 휴대폰 머리는 ${headTxt}을 향합니다. 놓은 뒤 「측정」을 누르고 손을 떼세요.`,
    short: `${where} · ③ 브라켓에 밀착 · 머리는 ${headTxt}`,
  };
}

/**
 * 위에서 본 브라켓 평면도 (외판 위, 바깥쪽 끝 아래 — 바깥쪽에서 외판을 바라보는 방향).
 * 설정의 회사 표준 정렬 미리보기용.
 */
export function towerPlanSVG(align: AlignCode, edge: RootEdge, labels: { labelPlus: string; labelMinus: string }, opts: { size?: number; edgeName?: string } = {}): string {
  const pl = towerPlacement(align, edge);
  const S = 0.5; // mm → px
  const cx = 150, top = 46;
  const X = (a: number) => cx - a * S; // +a = 화면 왼쪽
  const Y = (b: number) => top + b * S;
  const pt = (a: number, b: number) => `${X(a).toFixed(1)},${Y(b).toFixed(1)}`;
  const L = 400, H = 400, hb = 200;
  // 휴대폰 모서리
  const at = (s: number, t: number): P2 => [pl.c[0] + pl.u[0] * s + pl.v[0] * t, pl.c[1] + pl.u[1] * s + pl.v[1] * t];
  const W = PHONE_HALF_W, PL = PHONE_HALF_L;
  const corners: P2[] = [at(-W, -PL), at(W, -PL), at(W, PL), at(-W, PL)];
  const screen: P2[] = [at(-W + 5, -PL + 9), at(W - 5, -PL + 9), at(W - 5, PL - 13), at(-W + 5, PL - 13)];
  // 밀착 변: 휴대폰 중심에서 touch 방향에 있는 변
  const edges: [P2, P2][] = [[corners[0], corners[1]], [corners[1], corners[2]], [corners[2], corners[3]], [corners[3], corners[0]]];
  let best = -1e9, tEdge = edges[0];
  for (const [p, q] of edges) {
    const m: P2 = [(p[0] + q[0]) / 2 - pl.c[0], (p[1] + q[1]) / 2 - pl.c[1]];
    const d = m[0] * pl.touch[0] + m[1] * pl.touch[1];
    if (d > best) { best = d; tEdge = [p, q]; }
  }
  const tri = [at(-9, PL - 30), at(9, PL - 30), at(0, PL - 14)];
  const poly = (P: P2[]) => P.map(([a, b]) => pt(a, b)).join(' ');
  const shell = Array.from({ length: 13 }, (_, i) => { const a = -L / 2 - 30 + (i * (L + 60)) / 12; return pt(a, -0.0004 * a * a - 6); }).join(' ');
  const plusX = X(L / 2), minusX = X(-L / 2);
  const size = opts.size ?? 260;
  return `<svg viewBox="0 0 300 300" width="${size}" height="${size}" class="tower-plan" role="img" aria-label="브라켓 평면도: ${placementText(pl, labels).short}">
  <defs><pattern id="tp-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#9aa6b2" stroke-width="1.4"/></pattern></defs>
  <polygon points="${pt(-L / 2 - 30, -46)} ${pt(L / 2 + 30, -46)} ${pt(L / 2 + 30, -0.0004 * (L / 2 + 30) ** 2 - 6)} ${pt(-L / 2 - 30, -0.0004 * (L / 2 + 30) ** 2 - 6)}" fill="url(#tp-hatch)" opacity=".7"/>
  <polyline points="${shell}" fill="none" stroke="#7d8a97" stroke-width="3"/>
  <rect x="${X(L / 2)}" y="${Y(0)}" width="${L * S}" height="${H * S}" class="tp-plate"/>
  <line x1="${X(L / 2)}" y1="${Y(0)}" x2="${X(-L / 2)}" y2="${Y(0)}" class="tp-root"/>
  <rect x="${X(TOWER_T / 2)}" y="${Y(0)}" width="${TOWER_T * S}" height="${(H - 18) * S}" class="tp-web"/>
  <rect x="${X(L / 2 - 8)}" y="${Y(hb - TOWER_T / 2)}" width="${(L - 16) * S}" height="${TOWER_T * S}" class="tp-brk"/>
  <polygon points="${poly(corners)}" class="tp-phone"/>
  <polygon points="${poly(screen)}" class="tp-screen"/>
  <polygon points="${poly(tri)}" class="tp-head"/>
  <line x1="${X(tEdge[0][0])}" y1="${Y(tEdge[0][1])}" x2="${X(tEdge[1][0])}" y2="${Y(tEdge[1][1])}" class="tp-touch"/>
  <text x="150" y="14" text-anchor="middle" class="tp-t">외판 (루트)</text>
  <text x="${plusX}" y="${Y(0) - 9}" text-anchor="start" class="tp-end">${labels.labelPlus} 끝</text>
  <text x="${minusX}" y="${Y(0) - 9}" text-anchor="end" class="tp-end">${labels.labelMinus} 끝</text>
  <text x="${X(0) + (pl.side > 0 ? 6 : -6)}" y="${Y(60)}" text-anchor="${pl.side > 0 ? 'start' : 'end'}" class="tp-l">② 수직판</text>
  <text x="${X(-pl.side * (L / 2 - 14))}" y="${Y(hb) - 8}" text-anchor="${pl.side > 0 ? 'end' : 'start'}" class="tp-l">③ 브라켓</text>
  <text x="${X(-pl.side * (L / 2 - 14))}" y="${Y(H - 24)}" text-anchor="${pl.side > 0 ? 'end' : 'start'}" class="tp-l2">① 수평판</text>
  <text x="150" y="${Y(H) + 20}" text-anchor="middle" class="tp-t">바깥쪽 끝 · 여기서 외판을 봄</text>
</svg>`;
}
