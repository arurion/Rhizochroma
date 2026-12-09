import { clamp } from './math';
import { sanitizeStrokeOptions } from './options';
import { MAX_WIDTH_PX, type Point, type StrokeOptions } from './types';

/**
 * ウェイト一括変形 (Bold / Light) と自己交差除去 (SPEC §3.3-B)。旧 Océ 社特許 US5673371 (2005 年失効)。
 *
 * Bold (Δf > 0) / Light (Δf < 0) は、全ストロークの幅パラメータへ一括オフセット Δf [px] を足す形で行う。
 * rawPoints は変えないので非破壊で、後から Δf を変えて再構築できる。幅は常に [0.5, 50] px にクランプされ、
 * Light でも w_min > 0 を下回らない。
 */
export function morphWeightOptions(options: StrokeOptions, delta: number): StrokeOptions {
  const d = Number.isFinite(delta) ? delta : 0;
  const total = clamp((options.weightDelta ?? 0) + d, -MAX_WIDTH_PX, MAX_WIDTH_PX);
  const { weightDelta: _drop, ...rest } = options;
  return sanitizeStrokeOptions(total === 0 ? rest : { ...rest, weightDelta: total });
}

export interface Hit {
  /** 線分 ab 上の位置 0..1 */
  t: number;
  /** 線分 cd 上の位置 0..1 */
  u: number;
  p: Point;
}

/** 2 線分 ab, cd の交点 (端点での接触・平行は交差とみなさない)。 */
export function segmentIntersection(a: Point, b: Point, c: Point, d: Point): Hit | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
  const eps = 1e-9;
  if (t <= eps || t >= 1 - eps || u <= eps || u >= 1 - eps) return null;
  return { t, u, p: { x: a.x + t * rx, y: a.y + t * ry } };
}

/** 符号つき面積 (shoelace)。座標系が y 上向きなら反時計回りが正。 */
export function signedArea(poly: readonly Point[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

const MAX_POINTS = 6000;

/**
 * 自己交差除去: オフセットで輪郭が裏返ってできた余分な内部ループ (全体と逆向きのループ) を取り除く。
 * 交点を探し、交点から交点までのループの向きが全体の向きと逆なら、そのループを切り落として交点でつなぐ。
 * 全体と同じ向きのループ (筆が自分自身と重なった正当な重なり) は残す。
 * **小さなループだけ**を対象にする (面積が全体の maxAreaRatio 以下)。大きな逆向きの塊は、細い首で輪郭が交差した
 * 本物の形であることが多く、切り落とすとストロークの一部を失うため、残す。
 * 点数が多すぎる (O(n²) が重い) 場合は何もしない。
 */
export function removeInvertedLoops(poly: readonly Point[], maxIterations = 64, maxAreaRatio = 0.1): Point[] {
  let pts = poly.map((p) => ({ x: p.x, y: p.y }));
  for (let iter = 0; iter < maxIterations; iter++) {
    const n = pts.length;
    if (n < 4 || n > MAX_POINTS) break;
    const total = signedArea(pts);
    if (Math.abs(total) < 1e-9) break;
    const sign = Math.sign(total);
    let removed = false;
    search: for (let i = 0; i < n; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % n]!;
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue; // 先頭と末尾の線分は隣り合っている
        const c = pts[j]!;
        const d = pts[(j + 1) % n]!;
        if (Math.max(c.x, d.x) < minX || Math.min(c.x, d.x) > maxX || Math.max(c.y, d.y) < minY || Math.min(c.y, d.y) > maxY) continue;
        const hit = segmentIntersection(a, b, c, d);
        if (!hit) continue;
        const loop = [hit.p, ...pts.slice(i + 1, j + 1)];
        const loopArea = signedArea(loop);
        if (loopArea * sign < 0 && Math.abs(loopArea) <= maxAreaRatio * Math.abs(total)) {
          pts = [...pts.slice(0, i + 1), hit.p, ...pts.slice(j + 1)];
          removed = true;
          break search;
        }
      }
    }
    if (!removed) break;
  }
  return pts;
}
