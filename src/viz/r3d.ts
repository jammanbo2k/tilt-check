// 초경량 Canvas 2D 3D 렌더러 (three.js 대체)
// 다각형·선·화살표·라벨, 페인터 알고리즘(깊이 정렬), 램버트 음영, 궤도 카메라
import { V3, add, sub, scale, cross, dot, normalize, norm, rotate } from '../math/vec';

export interface Poly { kind: 'poly'; pts: V3[]; fill: string; alpha?: number; stroke?: string; lineWidth?: number; shade?: boolean; dash?: number[] }
export interface Line { kind: 'line'; a: V3; b: V3; color: string; width?: number; dash?: number[]; alpha?: number }
export interface Arrow { kind: 'arrow'; a: V3; b: V3; color: string; width?: number; head?: number }
export interface Label { p: V3; text: string; color?: string; bg?: string; size?: number; anchor?: 'left' | 'center' | 'right'; offset?: [number, number]; bold?: boolean }

export type Item = Poly | Line | Arrow;

export class Scene {
  items: Item[] = [];
  labels: Label[] = [];
  poly(pts: V3[], fill: string, o: Partial<Poly> = {}) { this.items.push({ kind: 'poly', pts, fill, shade: true, ...o }); }
  line(a: V3, b: V3, color: string, o: Partial<Line> = {}) { this.items.push({ kind: 'line', a, b, color, ...o }); }
  arrow(a: V3, b: V3, color: string, o: Partial<Arrow> = {}) { this.items.push({ kind: 'arrow', a, b, color, ...o }); }
  label(l: Label) { this.labels.push(l); }

  /** 직육면체: 중심 c, 반축 벡터 u,v,w */
  box(c: V3, u: V3, v: V3, w: V3, fill: string, o: Partial<Poly> = {}) {
    const P = (i: number, j: number, k: number) => add(add(add(c, scale(u, i)), scale(v, j)), scale(w, k));
    const faces: [number, number, number][][] = [
      [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
      [[-1, -1, -1], [-1, 1, -1], [1, 1, -1], [1, -1, -1]],
      [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
      [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]],
      [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
      [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]],
    ];
    for (const f of faces) this.poly(f.map(([i, j, k]) => P(i, j, k)), fill, o);
  }
}

export class Camera {
  eye: V3 = [0, -1000, 500];
  target: V3 = [0, 0, 0];
  up: V3 = [0, 0, 1];
  fovPx = 1.2; // 초점거리 (화면 짧은 변 배수)

  basis() {
    const f = normalize(sub(this.target, this.eye));
    let r = cross(f, this.up);
    if (norm(r) < 1e-9) r = cross(f, [1, 0, 0]);
    r = normalize(r);
    const u = cross(r, f);
    return { f, r, u };
  }
  /** 화면 드래그로 궤도 회전 */
  orbit(dx: number, dy: number) {
    const { r, u } = this.basis();
    let off = sub(this.eye, this.target);
    off = rotate(off, u, -dx * 0.01);
    off = rotate(off, r, -dy * 0.01);
    const newUp = rotate(rotate(this.up, u, -dx * 0.01), r, -dy * 0.01);
    this.eye = add(this.target, off);
    this.up = newUp;
  }
  zoom(f: number) {
    this.eye = add(this.target, scale(sub(this.eye, this.target), f));
  }
}

interface Proj { x: number; y: number; z: number }

export function render(ctx: CanvasRenderingContext2D, scene: Scene, cam: Camera, w: number, h: number, bg = '#ffffff') {
  const { f, r, u } = cam.basis();
  const F = Math.min(w, h) * cam.fovPx;
  const pr = (p: V3): Proj => {
    const d = sub(p, cam.eye);
    const z = Math.max(1, dot(d, f));
    return { x: w / 2 + (F * dot(d, r)) / z, y: h / 2 - (F * dot(d, u)) / z, z };
  };
  const light = normalize(add(scale(f, -0.6), add(scale(u, 0.6), scale(r, -0.3))));
  ctx.save();
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  type Drawable = { z: number; draw: () => void };
  const ds: Drawable[] = [];
  for (const it of scene.items) {
    if (it.kind === 'poly') {
      const ps = it.pts.map(pr);
      const z = ps.reduce((s, p) => s + p.z, 0) / ps.length;
      ds.push({
        z,
        draw: () => {
          let fill = it.fill;
          if (it.shade && it.pts.length >= 3) {
            const n0 = cross(sub(it.pts[1], it.pts[0]), sub(it.pts[2], it.pts[0]));
            if (norm(n0) > 0) {
              const n = normalize(n0);
              const k = 0.55 + 0.45 * Math.abs(dot(n, light));
              fill = shadeColor(it.fill, k);
            }
          }
          ctx.beginPath();
          ps.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
          ctx.closePath();
          ctx.globalAlpha = it.alpha ?? 1;
          if (fill !== 'none') { ctx.fillStyle = fill; ctx.fill(); }
          if (it.stroke) {
            ctx.setLineDash(it.dash ?? []);
            ctx.strokeStyle = it.stroke;
            ctx.lineWidth = it.lineWidth ?? 1;
            ctx.stroke();
            ctx.setLineDash([]);
          }
          ctx.globalAlpha = 1;
        },
      });
    } else if (it.kind === 'line') {
      const a = pr(it.a), b = pr(it.b);
      ds.push({
        z: Math.min(a.z, b.z) - 0.5,
        draw: () => {
          ctx.globalAlpha = it.alpha ?? 1;
          ctx.setLineDash(it.dash ?? []);
          ctx.strokeStyle = it.color;
          ctx.lineWidth = it.width ?? 2;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        },
      });
    } else {
      const a = pr(it.a), b = pr(it.b);
      ds.push({ z: Math.min(a.z, b.z) - 1, draw: () => drawArrow2D(ctx, a, b, it.color, it.width ?? 4, it.head ?? 14) });
    }
  }
  ds.sort((p, q) => q.z - p.z);
  for (const d of ds) d.draw();

  // 라벨은 항상 위에. 먼저 놓인 라벨과 겹치면 아래(안 되면 위)로 비켜 놓는다
  const placed: { x: number; y: number; w: number; h: number }[] = [];
  const hits = (x: number, y: number, tw: number, size: number) =>
    placed.some((r) => x - 4 < r.x + r.w && x + tw + 4 > r.x && y - size + 1 < r.y + r.h && y + 7 > r.y);
  for (const l of scene.labels) {
    const p = pr(l.p);
    const size = l.size ?? 14;
    ctx.font = `${l.bold === false ? '' : '700 '}${size}px system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
    const tw = ctx.measureText(l.text).width;
    const [ox, oy] = l.offset ?? [0, 0];
    let x = p.x + ox;
    let y = p.y + oy;
    if (l.anchor === 'center') x -= tw / 2;
    else if (l.anchor === 'right') x -= tw;
    x = Math.max(4, Math.min(w - tw - 6, x)); // 화면 밖으로 잘리지 않게
    y = Math.max(size + 4, Math.min(h - 8, y));
    if (hits(x, y, tw, size)) {
      const step = size + 9;
      let best = y;
      for (let k = 1; k <= 8; k++) {
        const down = y + k * step, up = y - k * step;
        if (down < h - 8 && !hits(x, down, tw, size)) { best = down; break; }
        if (up > size + 4 && !hits(x, up, tw, size)) { best = up; break; }
      }
      y = best;
    }
    placed.push({ x: x - 4, y: y - size + 1, w: tw + 8, h: size + 6 });
    if (l.bg !== 'none') {
      ctx.fillStyle = l.bg ?? 'rgba(255,255,255,0.88)';
      roundRect(ctx, x - 4, y - size + 1, tw + 8, size + 6, 4);
      ctx.fill();
    }
    ctx.fillStyle = l.color ?? '#111';
    ctx.fillText(l.text, x, y + 2);
  }
  ctx.restore();
}

function drawArrow2D(ctx: CanvasRenderingContext2D, a: Proj, b: Proj, color: string, width: number, head: number) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L = Math.hypot(dx, dy);
  if (L < 2) return;
  const ux = dx / L, uy = dy / L;
  const hh = Math.min(head, L * 0.6);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x - ux * hh * 0.8, b.y - uy * hh * 0.8);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(b.x - ux * hh - uy * hh * 0.55, b.y - uy * hh + ux * hh * 0.55);
  ctx.lineTo(b.x - ux * hh + uy * hh * 0.55, b.y - uy * hh - ux * hh * 0.55);
  ctx.closePath();
  ctx.fill();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function shadeColor(hex: string, k: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const c = (s: number) => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * k)));
  return `rgb(${c(16)},${c(8)},${c(0)})`;
}
