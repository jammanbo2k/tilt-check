// 현장 가이드 애니메이션 (등각 투영 기술도면 + CSS 애니메이션, 외부 의존성 없음)
//  1) 측정 불가 휴대폰 케이스   2) 기준 부재   3) 측정 부재
// 애니메이션 정의는 styles.css 의 .g-* 클래스. prefers-reduced-motion 이면 최종 상태로 정지.
import type { AlignCode } from '../math/frames';
import type { RootEdge } from '../math/compare';
import { towerPlacement, placementText, TowerPlacement, PHONE_HALF_W, PHONE_HALF_L } from './tower';

type P3 = [number, number, number];
type P2 = [number, number];

const C30 = Math.cos(Math.PI / 6);

/**
 * 등각 SVG 빌더: +x 오른쪽 아래, +y 왼쪽 아래, +z 위 (보는 사람 쪽 = +x,+y).
 * 주의: 이렇게 그린 (x, y, z)는 왼손 좌표다 (x × y = −z). 실물(오른손)을 그대로 넣으면 좌우가 뒤집혀 보이므로
 * 실물 좌표를 넣을 때는 한 축을 뒤집거나 mirror(화면 좌우 반전)를 켠다.
 */
class Iso {
  parts: string[] = [];
  private b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  constructor(private s = 0.5, readonly mirror = false) {}
  p(q: P3): P2 {
    const X = (this.mirror ? -1 : 1) * (q[0] - q[1]) * C30 * this.s;
    const Y = (q[0] + q[1]) * 0.5 * this.s - q[2] * this.s;
    this.grow(X, Y);
    return [X, Y];
  }
  private grow(x: number, y: number) {
    this.b.x0 = Math.min(this.b.x0, x); this.b.x1 = Math.max(this.b.x1, x);
    this.b.y0 = Math.min(this.b.y0, y); this.b.y1 = Math.max(this.b.y1, y);
  }
  pts(P: P3[]) { return P.map((q) => this.p(q).map((n) => n.toFixed(1)).join(',')).join(' '); }
  poly(P: P3[], cls: string) { this.parts.push(`<polygon class="${cls}" points="${this.pts(P)}"/>`); }
  path(P: P3[], cls: string, closed = false) {
    this.parts.push(`<polyline class="${cls}" points="${this.pts(closed ? [...P, P[0]] : P)}"/>`);
  }
  raw(s: string) { this.parts.push(s); }
  /** 지시선 + 라벨 (2D 오프셋) */
  label(at: P3, text: string, dx: number, dy: number, cls = 'g-lbl', anchor?: 'start' | 'end' | 'middle') {
    if (this.mirror) dx = -dx;
    anchor = anchor ?? (dx >= 0 ? 'start' : 'end');
    const [x, y] = this.p(at);
    const tx = x + dx, ty = y + dy;
    const w = text.length * 17;
    this.grow(anchor === 'start' ? tx + w : anchor === 'end' ? tx - w : tx + w / 2, ty - 14);
    this.grow(anchor === 'start' ? tx : anchor === 'end' ? tx : tx - w / 2, ty + 6);
    this.parts.push(`<g class="${cls}"><polyline class="g-leader" points="${x.toFixed(1)},${y.toFixed(1)} ${tx.toFixed(1)},${(ty - 5).toFixed(1)}"/><circle class="g-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3"/><text x="${(tx + (anchor === 'start' ? 4 : anchor === 'end' ? -4 : 0)).toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}">${text}</text></g>`);
  }
  svg(cls: string, title: string, pad = 14): string {
    const { x0, y0, x1, y1 } = this.b;
    const vb = `${(x0 - pad).toFixed(0)} ${(y0 - pad).toFixed(0)} ${(x1 - x0 + 2 * pad).toFixed(0)} ${(y1 - y0 + 2 * pad).toFixed(0)}`;
    return `<svg class="guide-svg ${cls}" viewBox="${vb}" role="img" aria-label="${title}"><title>${title}</title>${this.parts.join('')}</svg>`;
  }
}

/** 직육면체 (보이는 세 면만): 위, +x 앞, +y 앞 */
function box(g: Iso, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, cls: string) {
  g.poly([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], `${cls} f-y`);
  g.poly([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], `${cls} f-x`);
  g.poly([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], `${cls} f-z`);
}

/** 수평면 위에 놓인 휴대폰 (정렬 변이 dir 방향의 벽에 밀착) */
function phoneOnFace(g: Iso, wall: { x: number; y: number }, dir: P2, z: number, align: AlignCode, gap = 4) {
  // dir: 휴대폰 → 벽(normal 부재) 방향 단위벡터 (xy)
  // 등각 좌표는 왼손계라 실물의 '머리 → 오른쪽' 관계(시계 90°)가 여기서는 xDev = rot+90(yDev) 로 그려진다
  const rotM = (v: P2): P2 => [v[1], -v[0]]; // rot−90
  const neg = (v: P2): P2 => [-v[0], -v[1]];
  let yDev: P2;
  switch (align) {
    case 'TOP': yDev = dir; break;
    case 'BOTTOM': yDev = neg(dir); break;
    case 'RIGHT': yDev = rotM(dir); break; // x_dev = dir
    case 'LEFT': yDev = rotM(neg(dir)); break; // x_dev = -dir
  }
  const xDev: P2 = [-yDev[1], yDev[0]];
  const W = 36, L = 76, T = 8;
  const along = Math.abs(yDev[0] * dir[0] + yDev[1] * dir[1]) * L + Math.abs(xDev[0] * dir[0] + xDev[1] * dir[1]) * W;
  const c: P2 = [wall.x - dir[0] * (along + gap), wall.y - dir[1] * (along + gap)];
  const at = (a: number, b: number, zz: number): P3 => [c[0] + xDev[0] * a + yDev[0] * b, c[1] + xDev[1] * a + yDev[1] * b, zz];
  const corners: [number, number][] = [[-W, -L], [W, -L], [W, L], [-W, L]];
  g.raw('<g class="g-drop">');
  // 옆면 (보는 쪽만)
  for (let i = 0; i < 4; i++) {
    const [a1, b1] = corners[i], [a2, b2] = corners[(i + 1) % 4];
    const mx = (a1 + a2) / 2, my = (b1 + b2) / 2;
    const n: P2 = [xDev[0] * mx + yDev[0] * my, xDev[1] * mx + yDev[1] * my];
    if (n[0] + n[1] > 0) g.poly([at(a1, b1, z), at(a2, b2, z), at(a2, b2, z + T), at(a1, b1, z + T)], 'g-phone-side');
  }
  g.poly(corners.map(([a, b]) => at(a, b, z + T)), 'g-phone');
  g.poly([at(-W + 5, -L + 9, z + T), at(W - 5, -L + 9, z + T), at(W - 5, L - 13, z + T), at(-W + 5, L - 13, z + T)], 'g-screen');
  g.poly([at(-5, L - 7, z + T), at(5, L - 7, z + T), at(5, L - 4, z + T), at(-5, L - 4, z + T)], 'g-cam');
  // 밀착 변 (빨간색)
  const touch: P2 = dir;
  let best = 0, bestI = 0;
  for (let i = 0; i < 4; i++) {
    const [a1, b1] = corners[i], [a2, b2] = corners[(i + 1) % 4];
    const mx = (a1 + a2) / 2, my = (b1 + b2) / 2;
    const n: P2 = [xDev[0] * mx + yDev[0] * my, xDev[1] * mx + yDev[1] * my];
    const d = n[0] * touch[0] + n[1] * touch[1];
    if (d > best) { best = d; bestI = i; }
  }
  const [a1, b1] = corners[bestI], [a2, b2] = corners[(bestI + 1) % 4];
  g.path([at(a1, b1, z + T), at(a2, b2, z + T)], 'g-touch');
  g.raw('</g>');
  return at(0, 0, z + T);
}

function okBadge(g: Iso, at: P3, dx: number, dy: number) {
  if (g.mirror) dx = -dx;
  const [x, y] = g.p(at);
  g.raw(`<g class="g-ok" transform="translate(${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)})"><g class="g-pop"><circle r="15"/><path d="M-7 0 L-2 5 L7 -5"/></g></g>`);
}

// ───────────────── 2) 기준 부재 ─────────────────
/** DECK 주판 위 FRAME, FRAME에 붙은 STIFFENER의 주판과 평행한 윗면에 휴대폰 */
export function referenceGuideSVG(align: AlignCode = 'TOP'): string {
  const g = new Iso(0.5);
  const T = 12;
  const yW = 150, zS = 220, yS1 = yW + 190, xa = 70, xb = 570;
  // DECK 주판
  box(g, 0, 640, 0, 470, -T, 0, 'g-steel');
  // 주판 위에 STIFFENER 윗면을 투영한 점선 → '평행'을 읽히게
  g.path([[xa, yW, 0], [xb, yW, 0], [xb, yS1, 0], [xa, yS1, 0]], 'g-proj', true);
  g.path([[xb, yS1, 0], [xb, yS1, zS - 90]], 'g-proj');
  g.path([[xa, yS1, 0], [xa, yS1, zS - 90]], 'g-proj');
  // FRAME (주판 위에 선 웨브)
  box(g, 20, 620, yW - T, yW, 0, 320, 'g-frame');
  // STIFFENER (FRAME 소속 앵글): 윗면이 주판과 평행
  box(g, xa, xb, yW, yS1, zS - T, zS, 'g-hl-base');
  g.poly([[xa, yW, zS], [xb, yW, zS], [xb, yS1, zS], [xa, yS1, zS]], 'g-hl');
  box(g, xa, xb, yS1 - T, yS1, zS - 90, zS - T, 'g-steel');
  const c = phoneOnFace(g, { x: 320, y: yW }, [0, -1], zS, align);
  okBadge(g, c, 44, -44);
  g.label([40, yW - T, 300], 'FRAME', -14, -16);
  g.label([600, 440, 0], 'DECK 주판', 10, 34);
  g.label([xb - 40, yS1 - 20, zS], 'STIFFENER 윗면', 56, 40, 'g-lbl g-lbl-hl');
  g.label([xb, yS1, 60], '주판과 평행', 46, 8, 'g-lbl g-lbl-sub');
  return g.svg('g-ref', '기준 부재: FRAME에 붙은 STIFFENER 중 DECK 주판과 평행한 윗면에 휴대폰을 올려놓습니다');
}

// ───────────────── 3) 측정 부재 ─────────────────
/**
 * 브라켓 (도면 ISO 뷰 기준 — 타워브라켓 T.BKT.·지주브라켓 S.BKT. 공통 형상)
 *  ① 수평판: 400×400 정사각판, 한 변(루트)이 외판에 붙음 — 측정면
 *  ② 수직판: 외판에 직각인 큰 삼각판. 뒤쪽 긴 변이 외판에 붙고, 외판 쪽 아래 모서리에 스캘럽
 *  ③ 브라켓: 외판과 나란한 삼각판. 수평판 가운데(외판에서 200)에서 ②와 십자로 교차
 * 휴대폰은 외판 반대쪽 칸에 놓고, 정렬 변을 ③ 브라켓에 붙인다.
 */
/** 실물 평면 배치(브라켓 좌표)대로 휴대폰을 그림. M: 실물 (a, b, z) → 등각 좌표 */
function phoneAtPlan(g: Iso, M: (a: number, b: number, z: number) => P3, pl: TowerPlacement, z: number): P3 {
  const W = PHONE_HALF_W, L = PHONE_HALF_L, T = 8;
  const at = (s1: number, t1: number, zz: number): P3 => M(pl.c[0] + pl.u[0] * s1 + pl.v[0] * t1, pl.c[1] + pl.u[1] * s1 + pl.v[1] * t1, zz);
  const corners: [number, number][] = [[-W, -L], [W, -L], [W, L], [-W, L]];
  const C = at(0, 0, z);
  g.raw('<g class="g-drop">');
  for (let i = 0; i < 4; i++) {
    const [a1, b1] = corners[i], [a2, b2] = corners[(i + 1) % 4];
    const m = at((a1 + a2) / 2, (b1 + b2) / 2, z);
    if (m[0] - C[0] + (m[1] - C[1]) > 0) g.poly([at(a1, b1, z), at(a2, b2, z), at(a2, b2, z + T), at(a1, b1, z + T)], 'g-phone-side');
  }
  g.poly(corners.map(([a1, b1]) => at(a1, b1, z + T)), 'g-phone');
  g.poly([at(-W + 5, -L + 9, z + T), at(W - 5, -L + 9, z + T), at(W - 5, L - 13, z + T), at(-W + 5, L - 13, z + T)], 'g-screen');
  g.poly([at(-5, L - 7, z + T), at(5, L - 7, z + T), at(5, L - 4, z + T), at(-5, L - 4, z + T)], 'g-cam');
  // 머리 표시 (노란 삼각형)
  g.poly([at(-9, L - 30, z + T), at(9, L - 30, z + T), at(0, L - 16, z + T)], 'g-head');
  // 밀착 변 (빨간색): 닿는 부재 쪽
  let best = -Infinity, bi = 0;
  for (let i = 0; i < 4; i++) {
    const [a1, b1] = corners[i], [a2, b2] = corners[(i + 1) % 4];
    const ma = (a1 + a2) / 2, mb = (b1 + b2) / 2;
    const d = (pl.u[0] * ma + pl.v[0] * mb) * pl.touch[0] + (pl.u[1] * ma + pl.v[1] * mb) * pl.touch[1];
    if (d > best) { best = d; bi = i; }
  }
  const [a1, b1] = corners[bi], [a2, b2] = corners[(bi + 1) % 4];
  g.path([at(a1, b1, z + T), at(a2, b2, z + T)], 'g-touch');
  g.raw('</g>');
  return at(0, 0, z + T);
}

/**
 * 측정 부재: 브라켓. 휴대폰 위치·방향·밀착 변은 회사 표준 정렬과 루트변으로 계산 (§17).
 * 실물 좌표 (a = +r, b = 바깥쪽) → 등각: 휴대폰이 −r 쪽이면 x = xc − a (왼손계 보정),
 * +r 쪽이면 x = xc + a 로 그리고 화면을 좌우 반전 — 어느 쪽이든 휴대폰이 ② 앞쪽에 보인다.
 */
export function targetGuideSVG(align: AlignCode = 'TOP', edge: RootEdge = 'Y+'): string {
  const pl = towerPlacement(align, edge);
  const g = new Iso(0.62, pl.side > 0);
  const T = 10, S = 400, zP = 120;
  const x0 = 60, xc = x0 + S / 2, y0 = 60, y3 = y0 + S / 2;
  const M = (a: number, b: number, z: number): P3 => [g.mirror ? xc + a : xc - a, y0 + b, z];
  const k = 0.0011;
  const ys = (x: number) => y0 - k * (x - xc) * (x - xc); // 외판 (뒤쪽 곡면 벽)
  // 외판
  const xs = Array.from({ length: 11 }, (_, i) => x0 - 70 + i * 54);
  for (let i = 0; i < xs.length - 1; i++) {
    const a = xs[i], b = xs[i + 1];
    g.poly([[a, ys(a), zP - 150], [b, ys(b), zP - 150], [b, ys(b), zP + 500], [a, ys(a), zP + 500]], `g-shell f-y${i % 2 ? ' alt' : ''}`);
  }
  // ① 수평판 (뒤 변이 외판 곡면을 따라감)
  const back: [number, number, number][] = [];
  for (let x = x0; x <= x0 + S; x += 40) back.push([x, ys(x), zP]);
  g.poly([[x0 + S, ys(x0 + S), zP - T], [x0 + S, y0 + S, zP - T], [x0 + S, y0 + S, zP], [x0 + S, ys(x0 + S), zP]], 'g-hl-base f-x');
  g.poly([[x0, y0 + S, zP - T], [x0 + S, y0 + S, zP - T], [x0 + S, y0 + S, zP], [x0, y0 + S, zP]], 'g-hl-base f-y');
  g.poly([...back, [x0 + S, y0 + S, zP], [x0, y0 + S, zP]], 'g-hl');
  g.path(back, 'g-root');
  // ② 수직판 (x = xc 평면): 외판 쪽이 높은 삼각판, 외판 쪽 아래 모서리 스캘럽
  const H2 = 460, foot2 = y0 + S - 18;
  const z2 = (y: number) => zP + H2 * (1 - (y - y0) / (foot2 - y0)); // 빗변 높이
  const sc = 22; // 스캘럽 반경
  const scallop: [number, number, number][] = Array.from({ length: 7 }, (_, i): [number, number, number] => {
    const t = (Math.PI / 2) * (i / 6);
    return [xc, y0 + sc * Math.sin(t), zP + sc * Math.cos(t)];
  });
  // ③ 뒤쪽 부분(외판 ~ ③)과 앞쪽 부분(③ ~ 끝)으로 나눠 그려 겹침 순서를 맞춤
  g.poly([[xc, y0, zP + H2], ...scallop, [xc, y3, zP], [xc, y3, z2(y3)]], 'g-frame f-x');
  // ③ 브라켓 (y = y3 평면): 외판과 나란한 삼각판, 교차선에서 가장 높음
  const H3 = z2(y3) - zP;
  g.poly([[x0 + 8, y3, zP], [x0 + S - 8, y3, zP], [xc, y3, zP + H3]], 'g-steel f-y');
  // ② 앞쪽 부분
  g.poly([[xc, y3, zP], [xc, foot2, zP], [xc, y3, z2(y3)]], 'g-frame f-x');
  // 휴대폰
  const c = phoneAtPlan(g, M, pl, zP);
  okBadge(g, c, 52, -36);
  g.label([xc, y0 + 40, zP + H2 - 60], '② 수직판', -40, -26);
  g.label([xc - 90, y3, zP + 70], '③ 브라켓', -54, -40);
  g.label([x0 + S - 30, y0 + S - 20, zP], '① 수평판', 50, 46, 'g-lbl g-lbl-hl');
  g.label([x0 + S - 50, ys(x0 + S - 50), zP], '루트 (외판 접합)', 40, 60, 'g-lbl g-lbl-root');
  g.label([x0 - 40, ys(x0 - 40), zP + 420], '외판', -10, -10);
  g.label([xc, y0 + 10, zP + 12], '스캘럽', 70, -30, 'g-lbl g-lbl-sub');
  return g.svg('g-tgt', `측정 부재: 브라켓의 ① 수평판. ${placementText(pl).short}`);
}

// ───────────────── 1) 휴대폰 케이스 ─────────────────
function sidePanel(kind: 'grip' | 'wallet' | 'flat'): string {
  const ground = `<line class="c-ground" x1="8" y1="96" x2="192" y2="96"/>${Array.from({ length: 12 }, (_, i) => `<line class="c-hatch" x1="${14 + i * 15}" y1="97" x2="${6 + i * 15}" y2="106"/>`).join('')}`;
  const phone = (y: number, extra = '') => `<rect class="c-phone" x="40" y="${y}" width="120" height="9" rx="2.5"/>${extra}`;
  let body = '';
  if (kind === 'grip') {
    body = `<g class="c-rock">${phone(73)}<rect class="c-acc" x="88" y="82" width="24" height="5" rx="1"/><rect class="c-acc" x="92" y="87" width="16" height="9" rx="2"/></g>
      <circle class="c-contact bad" cx="100" cy="96" r="3.5"/>`;
  } else if (kind === 'wallet') {
    body = `<g class="c-slip"><g transform="rotate(-4 160 96)">${phone(76)}<rect class="c-acc" x="38" y="85" width="72" height="11" rx="3"/><rect class="c-card" x="44" y="87" width="60" height="7" rx="1.5"/><rect class="c-acc" x="110" y="85" width="52" height="4" rx="2"/></g></g>
      <circle class="c-contact bad" cx="60" cy="96" r="3.5"/>`;
  } else {
    body = `${phone(83)}<rect class="c-case" x="38" y="92" width="124" height="4" rx="2"/>
      <circle class="c-contact good" cx="44" cy="96" r="3.5"/><circle class="c-contact good" cx="156" cy="96" r="3.5"/>`;
  }
  return `<svg viewBox="0 56 200 54" class="cover-svg" aria-hidden="true">${ground}${body}</svg>`;
}

function topInset(kind: 'grip' | 'wallet' | 'flat'): string {
  const pts = kind === 'flat' ? [[8, 8], [36, 8], [8, 68], [36, 68]] : kind === 'grip' ? [[22, 38]] : [[10, 10], [34, 10]];
  return `<svg viewBox="0 0 44 76" class="cover-top" aria-hidden="true"><rect x="3" y="3" width="38" height="70" rx="6" class="c-top"/>${pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" class="c-contact ${kind === 'flat' ? 'good' : 'bad'}"/>`).join('')}${kind === 'flat' ? '<polygon points="8,8 36,8 36,68 8,68" class="c-plane"/>' : ''}</svg>`;
}

export function coverGuideHTML(compact = false): string {
  const items: { k: 'grip' | 'wallet' | 'flat'; ok: boolean; title: string; why: string }[] = [
    { k: 'grip', ok: false, title: '그립톡·링 거치대', why: '작은 받침 하나로 서서 흔들립니다' },
    { k: 'wallet', ok: false, title: '카드지갑 케이스', why: '두께가 고르지 않아 기울고 미끄러집니다' },
    { k: 'flat', ok: true, title: '얇고 평평한 케이스, 케이스 없음', why: '사용 가능. 뒷면이 3점 이상 닿아 고정됩니다' },
  ];
  return `<div class="cover-guide${compact ? ' compact' : ''}">${items.map((it) => `
    <div class="cover-item ${it.ok ? 'ok' : 'no'}">
      <div class="cover-art">${sidePanel(it.k)}<div>${topInset(it.k)}<span class="cover-toplbl">바닥 접촉점</span></div><span class="cover-mark" aria-label="${it.ok ? '사용 가능' : '측정 불가'}">${it.ok ? '✓' : '✕'}</span></div>
      <div class="cover-text"><b>${it.title}</b><span>${it.ok ? '' : '측정 불가. '}${it.why}</span></div>
    </div>`).join('')}
  </div>`;
}
