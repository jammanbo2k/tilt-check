// 3차원 벡터·회전 유틸리티 (외부 의존성 없음)
export type V3 = [number, number, number];

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export const v3 = (x: number, y: number, z: number): V3 => [x, y, z];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a: V3): V3 => {
  const n = norm(a);
  if (n === 0) throw new Error('zero vector');
  return [a[0] / n, a[1] / n, a[2] / n];
};
export const neg = (a: V3): V3 => [-a[0], -a[1], -a[2]];
export const lerp = (a: V3, b: V3, t: number): V3 => add(a, scale(sub(b, a), t));

/** 두 벡터 사이 각도 [deg]. atan2를 써서 작은 각에서도 정밀. */
export function angleBetweenDeg(a: V3, b: V3): number {
  return Math.atan2(norm(cross(a, b)), dot(a, b)) * RAD;
}

/** 로드리게스 회전: 단위축 axis 둘레로 angle[rad] 만큼 v를 회전 (오른손 법칙) */
export function rotate(v: V3, axis: V3, angle: number): V3 {
  if (angle === 0) return [v[0], v[1], v[2]];
  const k = normalize(axis);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const kxv = cross(k, v);
  const kdv = dot(k, v);
  return [
    v[0] * c + kxv[0] * s + k[0] * kdv * (1 - c),
    v[1] * c + kxv[1] * s + k[1] * kdv * (1 - c),
    v[2] * c + kxv[2] * s + k[2] * kdv * (1 - c),
  ];
}

/** 점 p를 pivot을 지나는 axis 둘레로 회전 */
export function rotateAbout(p: V3, pivot: V3, axis: V3, angle: number): V3 {
  return add(pivot, rotate(sub(p, pivot), axis, angle));
}

/** 회전벡터(축*각[rad])로 회전 */
export function rotateByVector(v: V3, rv: V3): V3 {
  const a = norm(rv);
  if (a < 1e-15) return [v[0], v[1], v[2]];
  return rotate(v, rv, a);
}

/** 3x3 행렬 (행 우선) */
export type M3 = [number, number, number, number, number, number, number, number, number];

export function matVec(m: M3, v: V3): V3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}
export function transpose(m: M3): M3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}
export function matMul(a: M3, b: M3): M3 {
  const r = new Array(9).fill(0) as M3;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
}
export function rotMat(axis: V3, angle: number): M3 {
  const ex = rotate([1, 0, 0], axis, angle);
  const ey = rotate([0, 1, 0], axis, angle);
  const ez = rotate([0, 0, 1], axis, angle);
  // 열벡터 = 회전된 기저
  return [ex[0], ey[0], ez[0], ex[1], ey[1], ez[1], ex[2], ey[2], ez[2]];
}
export const IDENTITY: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** a를 b로 보내는 최소 회전 행렬 */
export function rotFromTo(a: V3, b: V3): M3 {
  const an = normalize(a);
  const bn = normalize(b);
  const ax = cross(an, bn);
  const s = norm(ax);
  const c = dot(an, bn);
  if (s < 1e-15) {
    if (c > 0) return [...IDENTITY] as M3;
    // 반대 방향: 임의의 수직축으로 180°
    const perp = Math.abs(an[0]) < 0.9 ? normalize(cross(an, [1, 0, 0])) : normalize(cross(an, [0, 1, 0]));
    return rotMat(perp, Math.PI);
  }
  return rotMat(ax, Math.atan2(s, c));
}

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
export const round = (x: number, d: number) => {
  const f = Math.pow(10, d);
  return Math.round(x * f) / f;
};
