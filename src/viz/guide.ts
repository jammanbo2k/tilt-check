// 수정 가이드 3D 장면 + 2D 대체 뷰 + 뷰어 컴포넌트
import { V3, DEG, add, scale, sub, normalize, rotateAbout, rotate, cross, norm } from '../math/vec';
import { rootFrame, RootInfo, ResultCode, GuideTerms, mmText } from '../math/compare';
import { AlignCode, deviceToPiece } from '../math/frames';
import { towerPlacement, TowerPlacement, PHONE_HALF_W, PHONE_HALF_L, TOWER_T } from './tower';
import { Scene, Camera, render } from './r3d';
import { h } from '../ui/dom';

export interface GuideParams {
  cRootDeg: number;
  cTwistDeg: number;
  root: RootInfo;
  normalLengthMm?: number;
  alignCode: AlignCode;
  plateTopMm?: number;
  twistShiftMm?: number;
  tipMm?: number;
  gapMm?: number;
  codes: ResultCode[];
  uPiece?: V3; // 대상 판독 상방 (중력 방향 표시용)
  terms?: GuideTerms;
}
const T3 = (p: GuideParams) => ({
  member: p.terms?.upVerb ? '수직판' : 'normal 부재',
  top: p.terms?.top ?? '판 상단',
  up: p.terms?.upVerb ? '위' : '돌출 쪽',
  down: p.terms?.upVerb ? '아래' : '돌출 반대쪽',
  side: p.terms?.upVerb ? '위 (수직판 쪽)' : '돌출 쪽',
});

export type Stage = 'HINGE' | 'TWIST' | 'ALL';

const COL = {
  shell: '#aab3bf', plate: '#f2a33a', member: '#c3d0e0', ghost: '#1f9d55', orig: '#6b7280',
  arrow: '#d62828', axis: '#2a6fbf', phone: '#1d2433', screen: '#7fb3ff', mark: '#111827', grav: '#7c3aed',
};
const n: V3 = [0, 0, 1];
const f1 = (x: number) => (Math.abs(x) < 0.05 ? '0.0' : x.toFixed(1));
// mm 안내는 1 mm 단위 (§20)
const amt = (mm: number | undefined, deg: number) => (mm !== undefined ? mmText(mm, 1) : `${Math.abs(deg).toFixed(2)}°`);

export function exaggeration(p: GuideParams): number {
  const m = Math.max(Math.abs(p.cRootDeg), Math.abs(p.cTwistDeg));
  if (m < 0.005) return 1;
  return Math.max(1, Math.min(60, Math.round(6 / m)));
}

interface Geo {
  O: V3; r: V3; hh: V3; Lr: number; H: number; Lvis: number; t: number;
  foot: V3; footHalf: V3; phoneC: V3; phoneU: V3; phoneV: V3; Eplus: V3; Eminus: V3; top: V3;
  ts: V3; Ns: V3; R: number;
}

function geometry(p: GuideParams): Geo {
  const { r, h: hh } = rootFrame(p.root.edge, p.root.customHAngleDeg);
  // 치수가 없으면 표현용 대표 형상 사용
  const Lr = Math.max(50, p.root.lengthMm ?? 400);
  const H = Math.max(50, p.root.heightMm ?? 300);
  const O: V3 = [0, 0, 0];
  const C = scale(hh, H / 2);
  const corners = [-1, 1].flatMap((i) => [0, 1].map((j) => add(scale(r, (i * Lr) / 2), scale(hh, j * H))));
  const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
  const extX = Math.max(...xs) - Math.min(...xs), extY = Math.max(...ys) - Math.min(...ys);
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  // normal 부재 = 루트 반대쪽 변(h = H)에 선 수직판 (브라켓 표준)
  const memT = Math.max(8, Math.min(Lr, H) * 0.03);
  const foot: V3 = add(scale(hh, H - memT / 2), [0, 0, 0]);
  const footHalf: V3 = scale(r, Lr * 0.48);
  const Lvis = Math.min(p.normalLengthMm ?? H, 1.0 * Math.max(Lr, H));
  // 휴대폰: 정렬 변을 normal 부재(+Y)에 밀착
  const dUp = deviceToPiece([0, 1, 0], p.alignCode);
  const dRight = deviceToPiece([1, 0, 0], p.alignCode);
  const ps = Math.min(1, (0.75 * Math.min(extX, extY)) / 160);
  const halfAlongY = (Math.abs(dUp[1]) > 0.5 ? 75 : 35) * ps;
  // 휴대폰 → 수직판 방향(+h)에 정렬 변이 닿도록
  const phoneC: V3 = add(sub(foot, scale(hh, memT / 2 + 4 + halfAlongY)), [0, 0, 1]);
  void cx; void cy;
  const gm = (p.root.gammaDeg ?? 90) * DEG;
  const ts = add(scale(hh, Math.cos(gm)), scale(n, Math.sin(gm)));
  const Ns = sub(scale(hh, Math.sin(gm)), scale(n, Math.cos(gm)));
  return {
    O, r, hh, Lr, H, Lvis, t: Math.max(8, Math.min(Lr, H) * 0.03), foot, footHalf,
    phoneC, phoneU: scale(dRight, 35 * ps), phoneV: scale(dUp, 75 * ps),
    Eplus: scale(r, Lr / 2), Eminus: scale(r, -Lr / 2), top: scale(hh, H), ts: normalize(ts), Ns: normalize(Ns),
    R: p.root.radiusMm && p.root.radiusMm > 0 ? p.root.radiusMm : 2500,
  };
}

/** 몸체 자세 변환: 경첩(루트선 축, O 지남) → 비틀기(몸체 h 축, −r 끝 지남) */
function poseFn(g: Geo, hingeRad: number, twistRad: number) {
  const twistAxis = rotate(g.hh, g.r, hingeRad);
  return (p: V3): V3 => {
    const a = rotateAbout(p, g.O, g.r, hingeRad);
    return rotateAbout(a, g.Eminus, twistAxis, twistRad);
  };
}

function addBody(s: Scene, g: Geo, T: (p: V3) => V3, style: 'solid' | 'ghost' | 'orig') {
  const P = (a: number, b: number, z = 0): V3 => T(add(add(scale(g.r, a), scale(g.hh, b)), [0, 0, z]));
  const quad = [P(-g.Lr / 2, 0), P(g.Lr / 2, 0), P(g.Lr / 2, g.H), P(-g.Lr / 2, g.H)];
  const fh = g.footHalf;
  const mem = [T(sub(g.foot, fh)), T(add(g.foot, fh)), T(add(add(g.foot, fh), scale(n, g.Lvis))), T(add(sub(g.foot, fh), scale(n, g.Lvis)))];
  if (style === 'solid') {
    // 판 (두께)
    const back = [P(-g.Lr / 2, 0, -g.t), P(g.Lr / 2, 0, -g.t), P(g.Lr / 2, g.H, -g.t), P(-g.Lr / 2, g.H, -g.t)];
    s.poly(quad, COL.plate, { stroke: '#8a5a12', lineWidth: 1.5 });
    s.poly(back, COL.plate, {});
    for (let i = 0; i < 4; i++) s.poly([quad[i], quad[(i + 1) % 4], back[(i + 1) % 4], back[i]], COL.plate, {});
    // normal 부재: 기둥 (몸체에 붙어 함께 회전)
    const th = scale(g.hh, g.t / 2);
    const corners = (z: number): V3[] => [
      add(sub(g.foot, g.footHalf), scale(th, -1)), add(add(g.foot, g.footHalf), scale(th, -1)),
      add(add(g.foot, g.footHalf), th), add(sub(g.foot, g.footHalf), th),
    ].map((q) => T(add(q, [0, 0, z])));
    const b0 = corners(0), b1 = corners(g.Lvis);
    s.poly(b1, COL.member, { stroke: '#2a4d80', lineWidth: 1, alpha: 0.92 });
    for (let i = 0; i < 4; i++) s.poly([b0[i], b0[(i + 1) % 4], b1[(i + 1) % 4], b1[i]], COL.member, { stroke: '#2a4d80', lineWidth: 1, alpha: 0.92 });
    // 휴대폰
    const pc = g.phoneC, U = g.phoneU, V = g.phoneV;
    const ph = [T(sub(sub(pc, U), V)), T(sub(add(pc, U), V)), T(add(add(pc, U), V)), T(add(sub(pc, U), V))];
    s.poly(ph, COL.phone, { shade: false });
    const sc = (k: number): V3[] => [T(sub(sub(pc, scale(U, k)), scale(V, k * 0.85))), T(sub(add(pc, scale(U, k)), scale(V, k * 0.85))), T(add(add(pc, scale(U, k)), scale(V, k * 0.85))), T(add(sub(pc, scale(U, k)), scale(V, k * 0.85)))];
    s.poly(sc(0.82), COL.screen, { shade: false });
    // 휴대폰 윗쪽 표시(카메라)
    s.line(T(add(pc, scale(V, 0.95))), T(add(add(pc, scale(V, 0.95)), scale(U, 0.15))), '#ffffff', { width: 3 });
  } else {
    const col = style === 'ghost' ? COL.ghost : COL.orig;
    const dash = style === 'ghost' ? [] : [6, 5];
    s.poly(quad, 'none', { stroke: col, lineWidth: style === 'ghost' ? 2.5 : 1.5, dash, shade: false });
    s.poly(mem, 'none', { stroke: col, lineWidth: style === 'ghost' ? 2.5 : 1.5, dash, shade: false });
    if (style === 'ghost') s.poly(quad, COL.ghost, { alpha: 0.1, shade: false });
  }
  return { mem };
}

export function buildScene(p: GuideParams, stage: Stage, tAnim: number, k: number): Scene {
  if (p.terms?.upVerb) return buildTowerScene(p, stage, tAnim, k);
  const g = geometry(p);
  const s = new Scene();
  const cr = p.cRootDeg * DEG * k, ch = p.cTwistDeg * DEG * k;
  // 외판 (표현용 곡면)
  const S = Math.max(g.H, g.Lr) * 0.75;
  const na = 10, ns = 8;
  const shellPt = (a: number, sv: number): V3 => add(add(add(scale(g.r, a), scale(g.ts, sv)), scale(g.Ns, (sv * sv) / (2 * g.R))), scale(g.Ns, -1.5));
  for (let i = 0; i < na; i++)
    for (let j = 0; j < ns; j++) {
      const a0 = -g.Lr * 0.85 + (1.7 * g.Lr * i) / na, a1 = -g.Lr * 0.85 + (1.7 * g.Lr * (i + 1)) / na;
      const s0 = -S + (2 * S * j) / ns, s1 = -S + (2 * S * (j + 1)) / ns;
      s.poly([shellPt(a0, s0), shellPt(a1, s0), shellPt(a1, s1), shellPt(a0, s1)], COL.shell, { alpha: 0.55, stroke: '#c9d0d8', lineWidth: 0.7 });
    }
  // 마킹선
  s.line(shellPt(-g.Lr * 0.8, 0), shellPt(g.Lr * 0.8, 0), COL.mark, { width: 2.5, dash: [10, 7] });
  s.label({ p: shellPt(g.Lr * 0.82, 0), text: '마킹선', color: COL.mark, size: 13 });
  s.label({ p: shellPt(-g.Lr * 0.85, -S * 0.9), text: '외판 (표현용 곡면)', color: '#4b5563', size: 12, bold: false });

  const hingeFull = stage === 'TWIST' ? cr : stage === 'HINGE' ? cr : cr;
  let hNow = 0, tNow = 0;
  if (stage === 'HINGE') { hNow = cr * tAnim; tNow = 0; }
  else if (stage === 'TWIST') { hNow = cr; tNow = ch * tAnim; }
  else { hNow = cr * tAnim; tNow = ch * tAnim; }
  const target = stage === 'HINGE' ? poseFn(g, hingeFull, 0) : poseFn(g, cr, ch);
  const orig = poseFn(g, 0, 0);
  const cur = poseFn(g, hNow, tNow);

  addBody(s, g, orig, 'orig');
  addBody(s, g, target, 'ghost');
  addBody(s, g, cur, 'solid');

  // 돌출 쪽 표시
  const corner = add(g.Eminus, scale(g.hh, g.H));
  s.arrow(corner, add(corner, scale(n, Math.max(g.Lr, g.H) * 0.25)), '#374151', { width: 3, head: 10 });
  const tt = T3(p);
  s.label({ p: add(corner, scale(n, Math.max(g.Lr, g.H) * 0.27)), text: tt.side, color: '#374151', size: 12 });

  // 라벨: 루트선, 판 상단, 루트 끝 이름
  s.label({ p: orig(scale(g.r, 0)), text: '루트선', color: COL.axis, size: 13, offset: [6, 18] });
  if (stage === 'TWIST' || Math.abs(p.cRootDeg) < 0.01) s.label({ p: orig(g.top), text: tt.top, color: '#7a4a08', size: 13, offset: [6, -6] });
  s.label({ p: orig(g.Eplus), text: p.root.labelPlus || '+ 끝', color: '#b91c1c', size: 13, offset: [8, 16] });
  s.label({ p: orig(g.Eminus), text: p.root.labelMinus || '− 끝', color: COL.axis, size: 13, offset: [-8, 16], anchor: 'right' });

  // 단계별 화살표
  if (stage !== 'TWIST' && Math.abs(p.cRootDeg) >= 0.01) {
    s.line(scale(g.r, -g.Lr * 0.95), scale(g.r, g.Lr * 0.95), COL.axis, { width: 3, dash: [4, 4] });
    s.label({ p: scale(g.r, -g.Lr * 0.95), text: '회전축 = 루트선', color: COL.axis, size: 12, anchor: 'right', offset: [-4, -6] });
    const tgtTop = target(g.top);
    s.arrow(orig(g.top), tgtTop, COL.arrow, { width: 5 });
    s.label({ p: tgtTop, text: `${tt.top} ${amt(p.plateTopMm, p.cRootDeg)} ${p.cRootDeg > 0 ? tt.up : tt.down}`, color: COL.arrow, size: 15, offset: [10, -8] });
  }
  if (stage !== 'HINGE' && Math.abs(p.cTwistDeg) >= 0.01) {
    const from = poseFn(g, cr, 0)(g.Eplus), to = target(g.Eplus);
    s.arrow(from, to, COL.arrow, { width: 5 });
    s.label({ p: to, text: `${p.root.labelPlus || '+ 끝'} 끝 ${amt(p.twistShiftMm, p.cTwistDeg)} ${p.cTwistDeg > 0 ? tt.down : tt.up}`, color: COL.arrow, size: 15, offset: [10, 22] });
    const pin = target(g.Eminus);
    s.poly(circlePts(pin, g.r, n, Math.max(g.Lr, g.H) * 0.025), '#111827', { shade: false });
    s.label({ p: pin, text: `${p.root.labelMinus || '− 끝'} 끝 고정`, color: '#111827', size: 13, anchor: 'right', offset: [-10, -10] });
    if (p.codes.includes('TRIM') && p.gapMm !== undefined) {
      s.line(from, to, '#b91c1c', { width: 9, alpha: 0.5 });
      s.label({ p: add(from, scale(sub(to, from), 0.5)), text: `예상 갭 ${f1(p.gapMm)} mm`, color: '#b91c1c', size: 13, offset: [8, -14] });
    }
  }
  // normal 부재 끝단
  const tip0 = add(g.foot, scale(n, g.Lvis));
  const tipT = target(tip0);
  s.label({ p: orig(add(add(g.foot, g.footHalf), scale(n, g.Lvis * 0.85))), text: tt.member, color: '#7a4a08', size: 12, offset: [6, 0] });
  if (p.tipMm !== undefined && p.tipMm >= 0.05) {
    s.arrow(orig(tip0), tipT, '#9333ea', { width: 3, head: 10 });
    s.label({ p: tipT, text: `normal 부재 끝단 ${f1(p.tipMm)} mm${g.Lvis < (p.normalLengthMm ?? 0) ? ' (길이 축약 표시)' : ''}`, color: '#7e22ce', size: 12, offset: [8, -4] });
  }
  // 중력(아래) 방향 표시
  if (p.uPiece) {
    const base = add(g.Eplus, scale(g.hh, g.H));
    const down = scale(normalize(p.uPiece), -Math.max(g.Lr, g.H) * 0.3);
    s.arrow(base, add(base, down), COL.grav, { width: 3, head: 10 });
    s.label({ p: add(base, down), text: '아래(중력)', color: COL.grav, size: 12, offset: [6, 12] });
  }
  return s;
}

function circlePts(c: V3, u: V3, v: V3, rad: number): V3[] {
  const w = normalize(cross(u, v));
  const a = normalize(u), b = normalize(cross(w, a));
  return Array.from({ length: 14 }, (_, i) => {
    const t = (i / 14) * Math.PI * 2;
    return add(c, add(scale(a, Math.cos(t) * rad), scale(b, Math.sin(t) * rad)));
  });
}

export function defaultCamera(p: GuideParams): Camera {
  if (p.terms?.upVerb) return towerCamera(p);
  // 시점: 측정면 앞(휴대폰 화면 쪽, +n)에서, 화면 위쪽 = 실제 위쪽(중력 반대).
  // 측정면이 거의 수평이면 위에서 내려다보며 휴대폰 윗방향을 화면 위로 둔다.
  const g = geometry(p);
  const cam = new Camera();
  const dUp = deviceToPiece([0, 1, 0], p.alignCode);
  const C = add(scale(g.hh, g.H / 2), scale(n, g.Lvis * 0.3));
  const D = 2.3 * Math.max(g.Lr, g.H, g.Lvis);
  const ug = p.uPiece ? normalize(p.uPiece) : n;
  const inPlane = sub(ug, scale(n, ug[2]));
  const upIn = norm(inPlane) > 0.2 ? normalize(inPlane) : dUp; // 면 안에서 '위쪽'
  const side = normalize(cross(upIn, n));
  const dir = normalize(add(add(n, scale(upIn, -0.55)), scale(side, 0.45)));
  cam.target = C;
  cam.eye = add(C, scale(dir, D));
  // 화면 위 = 중력 반대 방향 (시선과 거의 평행하면 면 안의 위쪽)
  const f = scale(dir, -1);
  const upProj = sub(ug, scale(f, ug[0] * f[0] + ug[1] * f[1] + ug[2] * f[2]));
  cam.up = norm(upProj) > 0.35 ? normalize(upProj) : upIn;
  return cam;
}

// ───────────── 2D 대체 뷰 (SVG) ─────────────
export function fallback2D(p: GuideParams, k: number): string {
  if (p.terms?.upVerb) return towerFallback2D(p, k);
  const R = p.root;
  const tt = T3(p);
  const Lr = Math.max(50, R.lengthMm ?? 400), H = Math.max(50, R.heightMm ?? 300);
  const cr = p.cRootDeg * DEG * k, ch = p.cTwistDeg * DEG * k;
  const g = (R.gammaDeg ?? 90) * DEG;
  const W = 320, Hh = 250;
  // ① 옆모습: 관찰자는 +r 끝(휴대폰 기준 R.labelPlus) 쪽. 가로 = h(루트 → 수직판), 세로 = n(위)
  const sA = (W * 0.62) / H;
  const ox = 64, oy = Hh * 0.58;
  const P = (hh: number, nn: number) => [ox + hh * sA, oy - nn * sA] as const;
  const rot = (hh: number, nn: number, a: number) => [hh * Math.cos(a) - nn * Math.sin(a), hh * Math.sin(a) + nn * Math.cos(a)] as const;
  const Rs = R.radiusMm && R.radiusMm > 0 ? R.radiusMm : 2500;
  const shell: string[] = [];
  for (let i = -10; i <= 10; i++) {
    const sv = (i / 10) * H * 0.55;
    const c = (sv * sv) / (2 * Rs);
    const hh = sv * Math.cos(g) + c * Math.sin(g) - 6;
    const nn = sv * Math.sin(g) - c * Math.cos(g);
    shell.push(P(hh, nn).join(','));
  }
  const memH = H * 0.45;
  const body = (a: number, cls: string) => {
    const top = rot(H, 0, a), mt = rot(H, memH, a);
    const [x0, y0] = P(0, 0), [x1, y1] = P(top[0], top[1]), [x2, y2] = P(mt[0], mt[1]);
    return `<polyline class="${cls}" points="${x0},${y0} ${x1},${y1} ${x2},${y2}"/>`;
  };
  const t0 = P(H, 0), tT = P(...rot(H, 0, cr));
  const viewA = `<svg viewBox="0 0 ${W} ${Hh}" class="fb2d">
    <style>.fb2d .cur{fill:none;stroke:#6b7280;stroke-width:6;stroke-dasharray:6 5;stroke-linejoin:round}.fb2d .tgt{fill:none;stroke:#1f9d55;stroke-width:8;opacity:.85;stroke-linejoin:round}</style>
    <text x="10" y="20" font-size="13" font-weight="700">① 판 기울이기: ${esc(R.labelPlus)} 쪽에서 본 옆모습</text>
    <polyline points="${shell.join(' ')}" fill="none" stroke="#9aa3ad" stroke-width="7"/>
    <text x="${ox + 10}" y="${oy - H * 0.55 * sA * 0.82}" font-size="12" fill="#4a5866">외판</text>
    ${body(0, 'cur')}${body(cr, 'tgt')}
    ${arrowSvg(t0[0], t0[1], tT[0], tT[1])}
    <text x="${tT[0] - 4}" y="${tT[1] + (cr >= 0 ? -14 : 26)}" font-size="14" font-weight="800" fill="#d62828" text-anchor="end">${tt.top} ${amt(p.plateTopMm, p.cRootDeg)} ${cr >= 0 ? tt.up : tt.down}</text>
    <text x="${P(H, memH)[0] + 8}" y="${P(H, memH)[1] + 12}" font-size="12" fill="#4a5866">${tt.member}</text>
    <circle cx="${ox}" cy="${oy}" r="6" fill="#2a6fbf"/><text x="${ox + 10}" y="${oy + 20}" font-size="12" fill="#2a6fbf" font-weight="700">루트 (회전축)</text>
    <text x="10" y="${Hh - 8}" font-size="11" fill="#6b7280">점선 = 지금, 초록 = 맞출 자세, 각도 ×${k} 과장</text>
  </svg>`;
  // ② 루트 끝 옮기기: 휴대폰 아랫변(루트) 쪽에서 본 모습. 가로 = r(휴대폰 기준 오른쪽 = 오른쪽), 세로 = n(위)
  const sB = (W * 0.56) / Lr;
  const cxB = W / 2, cyB = Hh / 2 + 6;
  const mapB = (a: number, nn: number) => [cxB + a * sB, cyB - nn * sB] as const;
  const endM = -Lr / 2;
  const plusT = [endM + Lr * Math.cos(ch), -Lr * Math.sin(ch)];
  const [pmx, pmy] = mapB(endM, 0), [ppx, ppy] = mapB(Lr / 2, 0), [ptx, pty] = mapB(plusT[0], plusT[1]);
  const viewB = `<svg viewBox="0 0 ${W} ${Hh}" class="fb2d">
    <text x="10" y="20" font-size="13" font-weight="700">② 루트 끝 옮기기: 휴대폰 아랫변 쪽에서 본 모습</text>
    <text x="10" y="40" font-size="11" fill="#4a5866">검은 점선 = 마킹선 · 왼쪽/오른쪽은 휴대폰 기준</text>
    <line x1="${mapB(-Lr * 0.62, 0)[0]}" y1="${cyB}" x2="${mapB(Lr * 0.62, 0)[0]}" y2="${cyB}" stroke="#111827" stroke-width="2" stroke-dasharray="10 7"/>
    <line x1="${pmx}" y1="${pmy}" x2="${ppx}" y2="${ppy}" stroke="#6b7280" stroke-width="6" stroke-dasharray="6 5"/>
    <line x1="${pmx}" y1="${pmy}" x2="${ptx}" y2="${pty}" stroke="#1f9d55" stroke-width="8" opacity="0.85"/>
    ${arrowSvg(ppx, ppy, ptx, pty)}
    <circle cx="${pmx}" cy="${pmy}" r="7" fill="#111827"/>
    <text x="${pmx}" y="${pmy + 28}" font-size="13" text-anchor="middle" font-weight="700">${esc(R.labelMinus)} 끝</text>
    <text x="${pmx}" y="${pmy + 44}" font-size="12" text-anchor="middle">고정</text>
    <text x="${ppx}" y="${ppy + (pty <= ppy ? 28 : -14)}" font-size="13" text-anchor="middle" font-weight="700" fill="#b91c1c">${esc(R.labelPlus)} 끝</text>
    <text x="${ptx}" y="${pty + (pty <= ppy ? -12 : 26)}" font-size="14" text-anchor="middle" font-weight="800" fill="#d62828">${amt(p.twistShiftMm, p.cTwistDeg)} ${pty <= ppy ? tt.up : tt.down}</text>
    <text x="${W - 10}" y="${Hh - 30}" font-size="12" text-anchor="end" fill="#374151">↑ ${tt.side}</text>
    <text x="10" y="${Hh - 8}" font-size="11" fill="#6b7280">점선 = 지금, 초록 = 맞출 자세, 각도 ×${k} 과장</text>
  </svg>`;
  return viewA + viewB;
}

function arrowSvg(x1: number, y1: number, x2: number, y2: number): string {
  const L = Math.hypot(x2 - x1, y2 - y1);
  if (L < 3) return '';
  const ux = (x2 - x1) / L, uy = (y2 - y1) / L, hh = Math.min(12, L * 0.6);
  return `<line x1="${x1}" y1="${y1}" x2="${x2 - ux * hh * 0.8}" y2="${y2 - uy * hh * 0.8}" stroke="#d62828" stroke-width="4" stroke-linecap="round"/>
  <polygon points="${x2},${y2} ${x2 - ux * hh - uy * hh * 0.55},${y2 - uy * hh + ux * hh * 0.55} ${x2 - ux * hh + uy * hh * 0.55},${y2 - uy * hh - ux * hh * 0.55}" fill="#d62828"/>`;
}
const esc = (s: string) => (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;');

// ───────────── 뷰어 컴포넌트 ─────────────
export function guideViewer(p: GuideParams, opts: { initialStage?: Stage; single?: boolean } = {}): { el: HTMLElement; destroy: () => void } {
  const k = exaggeration(p);
  const hasHinge = Math.abs(p.cRootDeg) >= 0.01, hasTwist = Math.abs(p.cTwistDeg) >= 0.01;
  let stage: Stage = opts.initialStage ?? (hasHinge ? 'HINGE' : hasTwist ? 'TWIST' : 'ALL');
  let playing = true;
  let mode: '3d' | '2d' = supportsCanvas() ? '3d' : '2d';
  let cam = defaultCamera(p);
  const canvas = h('canvas', { class: 'g3d' }) as HTMLCanvasElement;
  const fb = h('div', { class: 'fb2d-wrap' });
  const badge = h('div', { class: 'exag' }, k > 1 ? `실제보다 ${k}배 크게 그림` : '');
  const stageBtns: Record<Stage, HTMLButtonElement> = {} as any;
  const mkStage = (s: Stage, label: string, enabled: boolean) => {
    const b = h('button', { class: 'seg', disabled: !enabled, onclick: () => { stage = s; t0 = performance.now(); sync(); } }, label) as HTMLButtonElement;
    stageBtns[s] = b;
    return b;
  };
  const playBtn = h('button', { class: 'btn small', onclick: () => { playing = !playing; playBtn.textContent = playing ? '⏸ 일시정지' : '▶ 재생'; } }, '⏸ 일시정지');
  const resetBtn = h('button', { class: 'btn small', onclick: () => { cam = defaultCamera(p); } }, '시점 초기화');
  const modeBtn = h('button', { class: 'btn small', onclick: () => { mode = mode === '3d' ? '2d' : '3d'; sync(); } }, '2D 보기');
  const legend = h('div', { class: 'legend' },
    h('span', { class: 'lg plate' }, '현재→이동'), h('span', { class: 'lg ghost' }, '목표(평행)'), h('span', { class: 'lg orig' }, '현재 위치'), h('span', { class: 'lg arrow' }, '움직일 방향'));
  const wrap = h('div', { class: 'guide-viewer' },
    h('div', { class: 'segbar', style: hasHinge && hasTwist && !opts.single ? {} : { display: 'none' } }, mkStage('HINGE', `1 ${p.terms?.hingeShort ?? '기울이기'}`, hasHinge), mkStage('TWIST', `${hasHinge ? 2 : 1} ${p.terms?.twistShort ?? '루트 끝'}`, hasTwist), mkStage('ALL', '전체', true)),
    h('div', { class: 'stage-wrap' }, canvas, fb, badge),
    h('details', { class: 'more-inline' }, h('summary', null, '그림 설정'), legend, h('div', { class: 'row gap' }, playBtn, resetBtn, modeBtn)));

  function sync() {
    for (const s of Object.keys(stageBtns) as Stage[]) stageBtns[s].classList.toggle('on', s === stage);
    canvas.style.display = mode === '3d' ? 'block' : 'none';
    badge.style.display = mode === '3d' && k > 1 ? '' : 'none';
    fb.style.display = mode === '2d' ? 'block' : 'none';
    playBtn.style.display = mode === '3d' ? '' : 'none';
    resetBtn.style.display = mode === '3d' ? '' : 'none';
    modeBtn.textContent = mode === '3d' ? '2D 보기' : '3D 보기';
    if (mode === '2d') fb.innerHTML = fallback2D(p, k);
  }

  // 포인터 궤도 조작
  let drag: { x: number; y: number } | null = null;
  const pts = new Map<number, { x: number; y: number }>();
  let pinch0 = 0;
  canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); drag = { x: e.clientX, y: e.clientY }; if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); } });
  canvas.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch0 > 0) cam.zoom(pinch0 / d);
      pinch0 = d;
      return;
    }
    if (drag) { cam.orbit(e.clientX - drag.x, e.clientY - drag.y); drag = { x: e.clientX, y: e.clientY }; }
  });
  const up = (e: PointerEvent) => { pts.delete(e.pointerId); drag = null; pinch0 = 0; };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); cam.zoom(e.deltaY > 0 ? 1.1 : 0.9); }, { passive: false });

  let raf = 0;
  let t0 = performance.now();
  let tFrozen = 1;
  const DUR = 2200, HOLD = 900;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    if (mode !== '3d' || !canvas.isConnected) return;
    const w = canvas.clientWidth || 360;
    const hgt = Math.round(Math.min(520, w * 0.8));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr); canvas.style.height = hgt + 'px';
    }
    let t: number;
    if (playing) {
      const el = (performance.now() - t0) % (DUR + HOLD);
      t = Math.min(1, el / DUR);
      t = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      tFrozen = t;
    } else t = tFrozen;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    render(ctx, buildScene(p, stage, t, k), cam, w, hgt);
  };
  sync();
  raf = requestAnimationFrame(frame);
  return { el: wrap, destroy: () => cancelAnimationFrame(raf) };
}

function supportsCanvas(): boolean {
  try { return !!document.createElement('canvas').getContext('2d'); } catch { return false; }
}

export { norm };

// ───────────── 브라켓 전용 장면 (① 수평판 + ② 수직판 + ③ 브라켓) ─────────────
interface TowerGeo {
  r: V3; hh: V3; L: number; H: number; H2: number; H3: number; hb: number; T: number;
  P: (a: number, b: number, z: number) => V3;
  phoneC: V3; phoneU: V3; phoneV: V3; touch: V3; pl: TowerPlacement; R: number; gm: number;
}

function towerGeo(p: GuideParams): TowerGeo {
  const { r, h: hh } = rootFrame(p.root.edge, p.root.customHAngleDeg);
  const L = Math.max(100, p.root.lengthMm ?? 400); // 루트 방향 폭
  const H = Math.max(100, p.root.heightMm ?? 400); // 외판 → 바깥쪽 깊이
  const P = (a: number, b: number, z: number): V3 => add(add(scale(r, a), scale(hh, b)), [0, 0, z]);
  const hb = H / 2, T = TOWER_T, H2 = 1.15 * H;
  const H3 = H2 * (1 - hb / (H - 18));
  // 회사 표준 정렬(밀착 변)·루트변으로 휴대폰 위치 계산 (§17)
  const pl = towerPlacement(p.alignCode, p.root.edge, L, H, p.root.customHAngleDeg);
  const vec = (q: [number, number], k: number): V3 => add(scale(r, q[0] * k), scale(hh, q[1] * k));
  return {
    r, hh, L, H, H2, H3, hb, T, P, phoneC: P(pl.c[0], pl.c[1], 1), phoneU: vec(pl.u, PHONE_HALF_W), phoneV: vec(pl.v, PHONE_HALF_L),
    touch: vec(pl.touch, 1), pl,
    R: p.root.radiusMm && p.root.radiusMm > 0 ? p.root.radiusMm : 2500, gm: (p.root.gammaDeg ?? 90) * DEG,
  };
}
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function towerPose(g: TowerGeo, hingeRad: number, twistRad: number, pivotPlus = false) {
  const twistAxis = rotate(g.hh, g.r, hingeRad);
  const pivotT = g.P(pivotPlus ? g.L / 2 : -g.L / 2, 0, 0);
  return (q: V3): V3 => rotateAbout(rotateAbout(q, [0, 0, 0], g.r, hingeRad), pivotT, twistAxis, twistRad);
}

function towerBody(s: Scene, g: TowerGeo, T: (q: V3) => V3, style: 'solid' | 'ghost' | 'orig') {
  const { P, L, H, H2, H3, hb } = g;
  const top = [P(-L / 2, 0, 0), P(L / 2, 0, 0), P(L / 2, H, 0), P(-L / 2, H, 0)].map(T);
  const sc = 22;
  const web: V3[] = [P(0, 0, H2), ...Array.from({ length: 7 }, (_, i) => { const t = (Math.PI / 2) * (i / 6); return P(0, sc * Math.sin(t), sc * Math.cos(t)); }), P(0, H - 18, 0)].map(T);
  const br: V3[] = [P(-L / 2 + 8, hb, 0), P(L / 2 - 8, hb, 0), P(0, hb, H3)].map(T);
  if (style === 'solid') {
    const bot = [P(-L / 2, 0, -g.T), P(L / 2, 0, -g.T), P(L / 2, H, -g.T), P(-L / 2, H, -g.T)].map(T);
    s.poly(top, COL.plate, { stroke: '#8a5a12', lineWidth: 1.5 });
    for (let i = 0; i < 4; i++) s.poly([top[i], top[(i + 1) % 4], bot[(i + 1) % 4], bot[i]], COL.plate, {});
    // ②·③ 은 서로 교차하므로 교차선에서 나눠 그려야 앞뒤가 맞게 보인다
    const webBack: V3[] = [P(0, 0, H2), ...Array.from({ length: 7 }, (_, i) => { const t = (Math.PI / 2) * (i / 6); return P(0, sc * Math.sin(t), sc * Math.cos(t)); }), P(0, hb, 0), P(0, hb, H3)].map(T);
    const webFront: V3[] = [P(0, hb, 0), P(0, H - 18, 0), P(0, hb, H3)].map(T);
    const brL: V3[] = [P(-L / 2 + 8, hb, 0), P(0, hb, 0), P(0, hb, H3)].map(T);
    const brR: V3[] = [P(0, hb, 0), P(L / 2 - 8, hb, 0), P(0, hb, H3)].map(T);
    s.poly(webBack, COL.member, { stroke: '#2a4d80', lineWidth: 1, alpha: 0.92 });
    s.poly(webFront, COL.member, { stroke: '#2a4d80', lineWidth: 1, alpha: 0.92 });
    s.poly(brL, '#b3bcc6', { stroke: '#3f4b57', lineWidth: 1, alpha: 0.95 });
    s.poly(brR, '#b3bcc6', { stroke: '#3f4b57', lineWidth: 1, alpha: 0.95 });
    const pc = g.phoneC, U = g.phoneU, V = g.phoneV;
    const at = (a: number, b: number) => T(add(add(pc, scale(U, a)), scale(V, b)));
    s.poly([at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], COL.phone, { shade: false });
    s.poly([at(-0.82, -0.8), at(0.82, -0.8), at(0.82, 0.72), at(-0.82, 0.72)], COL.screen, { shade: false });
    // 머리(윗변) 표시: 노란 삼각형
    s.poly([at(-0.3, 0.78), at(0.3, 0.78), at(0, 0.95)], '#ffc72c', { shade: false });
    // 밀착 변(빨간색): 닿는 부재 쪽 변
    const tU = dot3(U, g.touch), tV = dot3(V, g.touch);
    if (Math.abs(tV) >= Math.abs(tU)) { const sv = Math.sign(tV); s.line(at(-1, sv), at(1, sv), '#e0262f', { width: 5 }); }
    else { const su = Math.sign(tU); s.line(at(su, -1), at(su, 1), '#e0262f', { width: 5 }); }
  } else {
    const col = style === 'ghost' ? COL.ghost : COL.orig;
    const dash = style === 'ghost' ? [] : [6, 5];
    const lw = style === 'ghost' ? 2.5 : 1.5;
    s.poly(top, 'none', { stroke: col, lineWidth: lw, dash, shade: false });
    s.poly(web, 'none', { stroke: col, lineWidth: lw, dash, shade: false });
    if (style === 'ghost') s.poly(top, COL.ghost, { alpha: 0.1, shade: false });
  }
}

function buildTowerScene(p: GuideParams, stage: Stage, tAnim: number, k: number): Scene {
  const g = towerGeo(p);
  const s = new Scene();
  const tt = T3(p);
  const cr = p.cRootDeg * DEG * k, ch = p.cTwistDeg * DEG * k;
  // 외판: 루트선(h=0)을 지나 수평판과 γ 각도, 표현용 곡률
  const ts = add(scale(g.hh, Math.cos(g.gm)), [0, 0, Math.sin(g.gm)]);
  const Ns = sub(scale(g.hh, Math.sin(g.gm)), [0, 0, Math.cos(g.gm)]);
  const shellPt = (a: number, v: number): V3 => add(add(add(scale(g.r, a), scale(ts, v)), scale(Ns, (a * a) / (2 * g.R) - 1.5)), [0, 0, 0]);
  const na = 10, nv = 8;
  for (let i = 0; i < na; i++) for (let j = 0; j < nv; j++) {
    const a0 = -g.L * 0.8 + (1.6 * g.L * i) / na, a1 = -g.L * 0.8 + (1.6 * g.L * (i + 1)) / na;
    const v0 = -g.H * 0.45 + (g.H * 1.75 * j) / nv, v1 = -g.H * 0.45 + (g.H * 1.75 * (j + 1)) / nv;
    s.poly([shellPt(a0, v0), shellPt(a1, v0), shellPt(a1, v1), shellPt(a0, v1)], COL.shell, { alpha: 0.5, stroke: '#c9d0d8', lineWidth: 0.7 });
  }
  let hNow = 0, tNow = 0;
  if (stage === 'HINGE') hNow = cr * tAnim;
  else if (stage === 'TWIST') { hNow = cr; tNow = ch * tAnim; }
  else { hNow = cr * tAnim; tNow = ch * tAnim; }
  const pp = p.cTwistDeg < 0; // +r 끝이 올라가야 하면 +r 끝을 축으로 −r 끝을 내림
  const target = stage === 'HINGE' ? towerPose(g, cr, 0) : towerPose(g, cr, ch, pp);
  const orig = towerPose(g, 0, 0);
  towerBody(s, g, orig, 'orig');
  towerBody(s, g, target, 'ghost');
  towerBody(s, g, towerPose(g, hNow, tNow, pp), 'solid');
  // 루트선
  s.line(g.P(-g.L / 2, 0, 0.5), g.P(g.L / 2, 0, 0.5), COL.axis, { width: 4 });
  const sd = g.pl.side; // 휴대폰이 있는 쪽
  s.label({ p: g.P(0, g.H * 0.12, g.H2 * 0.8), text: '② 수직판', color: '#2a4d80', size: 12, offset: [6, 0] });
  if (stage === 'HINGE') {
    s.label({ p: g.P(-sd * g.L * 0.48, 0, 0), text: '루트', color: COL.axis, size: 12, offset: [8, 4] });
    s.label({ p: g.P(-sd * g.L * 0.4, g.H * 0.85, 0), text: '① 수평판', color: '#7a4a08', size: 13, offset: [10, 10] });
    s.label({ p: g.P(-sd * g.L * 0.32, g.hb, g.H3 * 0.25), text: '③ 브라켓', color: '#3f4b57', size: 12, anchor: 'right', offset: [-6, -10] });
  }
  s.label({ p: shellPt(-g.L * 0.75, g.H * 1.2), text: '외판', color: '#4b5563', size: 12, bold: false });
  if (stage !== 'TWIST' && Math.abs(p.cRootDeg) >= 0.01) {
    s.line(g.P(-g.L * 0.9, 0, 0), g.P(g.L * 0.9, 0, 0), COL.axis, { width: 2, dash: [4, 4] });
    // 바깥쪽 끝 화살표: 휴대폰 반대쪽에 두어 휴대폰을 가리지 않게
    const ea = -sd * g.L * 0.3;
    const from = orig(g.P(ea, g.H, 0)), to = target(g.P(ea, g.H, 0));
    s.arrow(from, to, COL.arrow, { width: 5 });
    s.label({ p: to, text: `${tt.top} ${amt(p.plateTopMm, p.cRootDeg)} ${p.cRootDeg > 0 ? tt.up : tt.down}`, color: COL.arrow, size: 15, anchor: 'center', offset: [0, p.cRootDeg > 0 ? -16 : 30] });
  }
  if (stage !== 'HINGE' && Math.abs(p.cTwistDeg) >= 0.01) {
    const mv = pp ? -1 : 1;
    const end = g.P((mv * g.L) / 2, g.H * 0.7, 0);
    const from = towerPose(g, cr, 0)(end), to = target(end);
    s.arrow(from, to, COL.arrow, { width: 5 });
    s.label({ p: to, text: `${pp ? p.root.labelMinus : p.root.labelPlus} 끝 ${amt(p.twistShiftMm, p.cTwistDeg)} ${tt.down}`, color: COL.arrow, size: 15, anchor: 'center', offset: [0, 34] });
    const pin = target(g.P((-mv * g.L) / 2, g.H * 0.7, 0));
    s.poly(circlePts(pin, g.r, g.hh, 9), '#111827', { shade: false });
    s.label({ p: pin, text: `${pp ? p.root.labelPlus : p.root.labelMinus} 끝 그대로`, color: '#111827', size: 13, anchor: 'center', offset: [0, 34] });
  }
  if (p.uPiece) {
    // 중력 표시는 외판 위쪽(판에서 떨어진 곳)에
    const base = shellPt(-sd * g.L * 0.6, g.H * 0.62);
    const down = scale(normalize(p.uPiece), -g.H * 0.24);
    s.arrow(base, add(base, down), COL.grav, { width: 3, head: 10 });
    s.label({ p: add(base, down), text: '아래(중력)', color: COL.grav, size: 12, offset: [6, 12] });
  }
  return s;
}

function towerCamera(p: GuideParams): Camera {
  const g = towerGeo(p);
  const cam = new Camera();
  const C = g.P(0, g.H * 0.55, g.H * 0.22);
  const D = 2.25 * Math.max(g.L, g.H2);
  // 바깥쪽(외판 반대쪽)에서 외판을 향해, 조금 위·오른쪽에서
  // 휴대폰이 있는 쪽에서 봐야 ② 수직판에 가리지 않는다
  const dir = normalize(add(add(scale(g.hh, 0.8), [0, 0, 1.0]), scale(g.r, 0.9 * g.pl.side)));
  cam.target = C;
  cam.eye = add(C, scale(dir, D));
  const ug = p.uPiece ? normalize(p.uPiece) : ([0, 0, 1] as V3);
  const f = scale(dir, -1);
  const upProj = sub(ug, scale(f, dot3(ug, f)));
  cam.up = norm(upProj) > 0.35 ? normalize(upProj) : [0, 0, 1];
  return cam;
}

function towerFallback2D(p: GuideParams, k: number): string {
  const R = p.root, tt = T3(p);
  const L = Math.max(100, R.lengthMm ?? 400), H = Math.max(100, R.heightMm ?? 400);
  const H2 = 1.15 * H, hb = H / 2, H3 = H2 * (1 - hb / (H - 18));
  const cr = p.cRootDeg * DEG * k, ch = p.cTwistDeg * DEG * k;
  const W = 320, Hh = 260;
  const rot = (u: number, v: number, a: number, pu = 0, pv = 0) => {
    const du = u - pu, dv = v - pv;
    return [pu + du * Math.cos(a) - dv * Math.sin(a), pv + du * Math.sin(a) + dv * Math.cos(a)] as const;
  };
  // ① 옆모습 (관찰자: +r 끝 쪽). 가로 = h (외판 → 바깥쪽), 세로 = n
  const ox = 70, oy = 200;
  const sA = Math.min((W * 0.62) / H, (oy - 40) / H2);
  const A = (u: number, v: number) => `${(ox + u * sA).toFixed(1)},${(oy - v * sA).toFixed(1)}`;
  const side = (a: number, cls: string) => {
    const pts = [[0, 0], [H, 0]].map(([u, v]) => A(...rot(u, v, a)));
    const web = [[0, 0], [H - 18, 0], [0, H2]].map(([u, v]) => A(...rot(u, v, a)));
    const brk = [[hb, 0], [hb, H3]].map(([u, v]) => A(...rot(u, v, a)));
    return `<polyline class="${cls}" points="${pts.join(' ')}"/><polygon class="${cls} web" points="${web.join(' ')}"/><polyline class="${cls}" points="${brk.join(' ')}"/>`;
  };
  const e0 = A(H, 0).split(',').map(Number), e1 = A(...rot(H, 0, cr)).split(',').map(Number);
  const viewA = `<svg viewBox="0 0 ${W} ${Hh}" class="fb2d">
    <style>.fb2d .cur{fill:none;stroke:#6b7280;stroke-width:5;stroke-dasharray:6 5;stroke-linejoin:round}.fb2d .tgt{fill:none;stroke:#1f9d55;stroke-width:7;opacity:.85;stroke-linejoin:round}.fb2d .web{stroke-width:2.5;fill:rgba(31,157,85,.06)}.fb2d .cur.web{fill:none}</style>
    <text x="10" y="20" font-size="13" font-weight="700">① 앞뒤 기울기: ${esc(R.labelPlus)} 쪽에서 본 옆모습</text>
    <line x1="${ox - 4}" y1="${oy + 40}" x2="${ox - 4}" y2="${oy - H2 * sA - 10}" stroke="#9aa3ad" stroke-width="7"/>
    <text x="${ox - 12}" y="${oy + 36}" font-size="12" text-anchor="end" fill="#4a5866">외판</text>
    ${side(0, 'cur')}${side(cr, 'tgt')}
    ${arrowSvg(e0[0], e0[1], e1[0], e1[1])}
    <text x="${e1[0] - 2}" y="${e1[1] + (cr >= 0 ? -14 : 26)}" font-size="14" font-weight="800" fill="#d62828" text-anchor="end">${tt.top} ${amt(p.plateTopMm, p.cRootDeg)} ${cr >= 0 ? tt.up : tt.down}</text>
    <text x="${ox + 10}" y="${oy - H2 * sA * 0.7}" font-size="12" fill="#2a4d80">② 수직판</text>
    <text x="${ox + hb * sA + 6}" y="${oy - H3 * sA - 4}" font-size="12" fill="#3f4b57">③ 브라켓</text>
    <circle cx="${ox}" cy="${oy}" r="6" fill="#2a6fbf"/><text x="${ox + 8}" y="${oy + 20}" font-size="12" fill="#2a6fbf" font-weight="700">루트 (회전축)</text>
    <text x="10" y="${Hh - 8}" font-size="11" fill="#6b7280">점선 = 지금, 초록 = 맞출 자세, 각도 ×${k} 과장</text>
  </svg>`;
  // ② 앞모습 (관찰자: 바깥쪽에서 외판을 바라봄). 가로 = −r (휴대폰 기준 오른쪽이 오른쪽), 세로 = n
  const cx = W / 2, cy = 190;
  const sB = Math.min((W * 0.62) / L, (cy - 56) / H2);
  const B = (u: number, v: number) => `${(cx + u * sB).toFixed(1)},${(cy - v * sB).toFixed(1)}`;
  // r 좌표 a → 화면 u = −a. 비틀기: −r 끝(화면 오른쪽, u=+L/2)을 축으로, h 둘레 c_h
  const pp = p.cTwistDeg < 0;
  const pivU = pp ? -L / 2 : L / 2; // 화면 u: +r 끝 = 왼쪽(−L/2)
  const movU = -pivU;
  const front = (b: number, cls: string) => {
    const R2 = (u: number, v: number) => rot(u, v, b, pivU, 0);
    const plate = [[-L / 2, 0], [L / 2, 0]].map(([u, v]) => B(...R2(u, v)));
    const brk = [[-L / 2 + 8, 0], [L / 2 - 8, 0], [0, H3]].map(([u, v]) => B(...R2(u, v)));
    const web = [[0, 0], [0, H2]].map(([u, v]) => B(...R2(u, v)));
    return `<polyline class="${cls}" points="${plate.join(' ')}"/><polygon class="${cls} web" points="${brk.join(' ')}"/><polyline class="${cls}" points="${web.join(' ')}"/>`;
  };
  // 화면 회전각: +r 끝(화면 왼쪽)이 −n으로 가면(c_h>0) 화면에서 왼쪽 끝이 내려감 = 반시계(+) 방향
  const bAng = ch;
  const m0 = B(movU, 0).split(',').map(Number), m1 = B(...rot(movU, 0, bAng, pivU, 0)).split(',').map(Number);
  const [pmx, pmy] = B(pivU, 0).split(',').map(Number);
  const fixedName = pp ? R.labelPlus : R.labelMinus, movingName = pp ? R.labelMinus : R.labelPlus;
  const viewB = `<svg viewBox="0 0 ${W} ${Hh}" class="fb2d">
    <text x="10" y="20" font-size="13" font-weight="700">② 좌우 기울기: 바깥쪽에서 외판을 바라본 모습</text>
    <text x="10" y="38" font-size="11" fill="#4a5866">왼쪽·오른쪽은 휴대폰 기준과 같습니다</text>
    ${front(0, 'cur')}${front(bAng, 'tgt')}
    ${arrowSvg(m0[0], m0[1], m1[0], m1[1])}
    <circle cx="${pmx}" cy="${pmy}" r="7" fill="#111827"/>
    <text x="${pmx}" y="${pmy + 26}" font-size="13" text-anchor="middle" font-weight="700">${esc(fixedName)} 끝 그대로</text>
    <text x="${m0[0]}" y="${m0[1] - 14}" font-size="13" text-anchor="middle" font-weight="700" fill="#b91c1c">${esc(movingName)} 끝</text>
    <text x="${m1[0]}" y="${m1[1] + 28}" font-size="14" text-anchor="middle" font-weight="800" fill="#d62828">${amt(p.twistShiftMm, p.cTwistDeg)} ${tt.down}</text>
    <text x="${cx + 6}" y="${cy - H2 * sB * 0.6}" font-size="12" fill="#2a4d80">② 수직판</text>
    <text x="${cx - L * sB * 0.38}" y="${cy - 10}" font-size="12" fill="#3f4b57">③ 브라켓</text>
    <text x="10" y="${Hh - 8}" font-size="11" fill="#6b7280">점선 = 지금, 초록 = 맞출 자세, 각도 ×${k} 과장</text>
  </svg>`;
  return viewA + viewB;
}
