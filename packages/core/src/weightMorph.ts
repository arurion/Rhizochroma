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

/** 閉じた折れ線の周長 */
export function perimeter(poly: readonly Point[]): number {
  let len = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    len += Math.hypot(q.x - p.x, q.y - p.y);
  }
  return len;
}

/** 閉じた折れ線が自己交差を持たない単純ループか (隣り合う辺は除く。O(n²) なので小さなループ用)。 */
export function isSimpleLoop(poly: readonly Point[]): boolean {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentIntersection(poly[i]!, poly[(i + 1) % n]!, poly[j]!, poly[(j + 1) % n]!)) return false;
    }
  }
  return true;
}

/** 単純ループかを調べる上限の頂点数 (これより大きいループは、小さな裏返りではないとみなして残す) */
const MAX_SIMPLE_CHECK = 500;

/**
 * 切り落としてよい「小さな裏返りループ」の条件。面積の比だけで判定すると、交差する囲み文字のように
 * 外周 (負の面積) と結び目の穴 (正の面積) が相殺して、文字の大半を「小さな逆ループ」と誤判定する
 * (実機の不具合)。面積が相殺しても誤魔化せない、頂点数・周長・大きさでも制限する。
 */
export interface LoopLimits {
  /** ループの頂点数の上限 = max(4, floor(全頂点数 × この割合)) (既定 0.25) */
  maxVertexRatio?: number;
  /** ループの周長の上限 = 輪郭全体の周長 × この割合 (既定 0.15) */
  maxPerimeterRatio?: number;
  /** ループの外接矩形の長い方の辺の上限 [輪郭と同じ単位]。省略すると制限しない。ストローク幅の数倍を渡す。 */
  maxSize?: number;
}

/**
 * 自己交差除去: オフセットで輪郭が裏返ってできた余分な内部ループ (全体と逆向きのループ) を取り除く。
 * 交点を探し、交点から交点までのループの向きが全体の向きと逆なら、そのループを切り落として交点でつなぐ。
 * 全体と同じ向きのループ (筆が自分自身と重なった正当な重なり) は残す。
 * **小さなループだけ**を対象にする (面積が全体の maxAreaRatio 以下)。大きな逆向きの塊は、細い首で輪郭が交差した
 * 本物の形であることが多く、切り落とすとストロークの一部を失うため、残す。
 * 面積の比だけでは、交差する囲み文字のように正負の面積が相殺して文字の大半を誤って切り落とすため、
 * 頂点数・周長・大きさ・単純ループかどうか (LoopLimits) でも制限し、**局所的で小さな裏返りだけ**を切り落とす。
 * 点数が多すぎる (O(n²) が重い) 場合は何もしない。
 */
export function removeInvertedLoops(poly: readonly Point[], maxIterations = 64, maxAreaRatio = 0.1, limits: LoopLimits = {}): Point[] {
  const vertexRatio = limits.maxVertexRatio ?? 0.25;
  const perimeterRatio = limits.maxPerimeterRatio ?? 0.15;
  let pts = poly.map((p) => ({ x: p.x, y: p.y }));
  for (let iter = 0; iter < maxIterations; iter++) {
    const n = pts.length;
    if (n < 4 || n > MAX_POINTS) break;
    const total = signedArea(pts);
    if (Math.abs(total) < 1e-9) break;
    const sign = Math.sign(total);
    const maxVertices = Math.max(4, Math.floor(n * vertexRatio));
    const maxPerimeter = perimeter(pts) * perimeterRatio;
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
        if (loopArea * sign < 0 && Math.abs(loopArea) <= maxAreaRatio * Math.abs(total) && isLocalLoop(loop, maxVertices, maxPerimeter, limits.maxSize)) {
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

/** 切り落としてよい局所的なループか (頂点数・周長・大きさ・単純ループ)。 */
function isLocalLoop(loop: readonly Point[], maxVertices: number, maxPerimeter: number, maxSize: number | undefined): boolean {
  if (loop.length > maxVertices || perimeter(loop) > maxPerimeter) return false;
  if (maxSize !== undefined) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of loop) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    if (Math.max(maxX - minX, maxY - minY) > maxSize) return false;
  }
  return loop.length <= MAX_SIMPLE_CHECK && isSimpleLoop(loop);
}
