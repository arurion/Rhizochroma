import { clamp, lerp } from './math';
import type { Point } from './types';

export interface CubicSegment {
  p0: Point;
  c1: Point;
  c2: Point;
  p1: Point;
}

/** Lean: cross2D */
export const cross2D = (ax: number, ay: number, bx: number, by: number): number => ax * by - ay * bx;

/**
 * 3 点 a, b, c がほぼ一直線上か。Lean の判定
 *   cross2D (c − a) (b − a) = 0
 * を、浮動小数点向けに「2 辺の長さの積で正規化した外積 ≈ 0」とした版。
 * どちらかの辺の長さが 0 のときも共線 (= 直線化) として扱う。
 */
export function isCollinear(a: Point, b: Point, c: Point, eps = 1e-6): boolean {
  const acx = c.x - a.x;
  const acy = c.y - a.y;
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const crs = cross2D(acx, acy, abx, aby);
  const scale = Math.hypot(acx, acy) * Math.hypot(abx, aby);
  return Math.abs(crs) <= eps * scale;
}

/**
 * Catmull-Rom (t = 0.5) → 三次ベジェ。区間 P1→P2 の制御点:
 *   C1 = P1 + (P2 − P0) / 6,  C2 = P2 − (P3 − P1) / 6
 * 端点は複製して扱う。
 *
 * 共線ガード (Lean 定理2 collinear_no_overshoot): P0,P1,P2 が一直線なら C1 = P1。
 * 対称に、P1,P2,P3 が一直線なら C2 = P2。これにより直線入力でオーバーシュートしない。
 * 先頭・末尾区間は複製端点のため常に片側がガードされ、端での余計な膨らみも出ない。
 */
export function catmullRomSegments(points: readonly Point[]): CubicSegment[] {
  const n = points.length;
  const segs: CubicSegment[] = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[Math.max(i - 1, 0)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(i + 2, n - 1)]!;
    const c1 = isCollinear(p0, p1, p2)
      ? { x: p1.x, y: p1.y }
      : { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = isCollinear(p3, p2, p1)
      ? { x: p2.x, y: p2.y }
      : { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    segs.push({ p0: p1, c1, c2, p1: p2 });
  }
  return segs;
}

/**
 * de Casteljau 法で評価する。同じ座標の制御点同士の lerp は厳密に元の値を返すため、
 * 直線入力 (制御点 = 端点) では浮動小数点誤差による微小な膨らみも出ない。
 */
export function evalCubic(seg: CubicSegment, t: number): Point {
  const ax = lerp(seg.p0.x, seg.c1.x, t);
  const ay = lerp(seg.p0.y, seg.c1.y, t);
  const bx = lerp(seg.c1.x, seg.c2.x, t);
  const by = lerp(seg.c1.y, seg.c2.y, t);
  const cx = lerp(seg.c2.x, seg.p1.x, t);
  const cy = lerp(seg.c2.y, seg.p1.y, t);
  const dx = lerp(ax, bx, t);
  const dy = lerp(ay, by, t);
  const ex = lerp(bx, cx, t);
  const ey = lerp(by, cy, t);
  return { x: lerp(dx, ex, t), y: lerp(dy, ey, t) };
}

const MAX_STEPS_PER_SEGMENT = 64;

/**
 * 中心線を Catmull-Rom で補間し、約 maxStep 間隔の細かい点列にする。
 * 幅は区間内で線形補間する。入力点は必ずそのまま出力に含まれる。
 */
export function sampleCenterline(
  points: readonly Point[],
  widths: readonly number[],
  maxStep = 4,
): { points: Point[]; widths: number[] } {
  const n = points.length;
  if (n === 0) return { points: [], widths: [] };
  const first = points[0]!;
  const outP: Point[] = [{ x: first.x, y: first.y }];
  const outW: number[] = [widths[0] ?? 0];
  const step = Number.isFinite(maxStep) && maxStep > 0 ? maxStep : 4;
  const segs = catmullRomSegments(points);
  segs.forEach((seg, i) => {
    const polyLen =
      Math.hypot(seg.c1.x - seg.p0.x, seg.c1.y - seg.p0.y) +
      Math.hypot(seg.c2.x - seg.c1.x, seg.c2.y - seg.c1.y) +
      Math.hypot(seg.p1.x - seg.c2.x, seg.p1.y - seg.c2.y);
    const steps = clamp(Math.ceil(polyLen / step), 1, MAX_STEPS_PER_SEGMENT);
    const w0 = widths[i] ?? widths[widths.length - 1] ?? 0;
    const w1 = widths[i + 1] ?? w0;
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      outP.push(k === steps ? { x: seg.p1.x, y: seg.p1.y } : evalCubic(seg, t));
      outW.push(lerp(w0, w1, t));
    }
  });
  return { points: outP, widths: outW };
}
