import { clamp, round3 } from './math';
import type { PathCommand, Point } from './types';
import { removeInvertedLoops } from './weightMorph';

/**
 * パス簡略化: Schneider 三次ベジェフィッティング (SPEC §2.4)。
 * 出典: Philip J. Schneider, "An Algorithm for Automatically Fitting Digitized Curves"
 * (Graphics Gems, 1990 / Public Domain)。
 *
 * 細密なポリゴン点列を、コーナーで区切って区間ごとに最小二乗 + Newton-Raphson 再パラメータ化で
 * フィットし、許容誤差 tolerance 内に収まる最小点数の三次ベジェ列へ変換する。
 * 直線に近い区間は L にする。入力が閉じた輪郭なら出力も必ず M … Z。
 */

type Bez = [Point, Point, Point, Point];

const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const mul = (a: Point, s: number): Point => ({ x: a.x * s, y: a.y * s });
const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y;
const len = (a: Point): number => Math.hypot(a.x, a.y);
const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const norm = (a: Point): Point => {
  const l = len(a);
  return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
};

function bezierAt(b: Bez, t: number): Point {
  const mt = 1 - t;
  const c0 = mt * mt * mt;
  const c1 = 3 * mt * mt * t;
  const c2 = 3 * mt * t * t;
  const c3 = t * t * t;
  return {
    x: c0 * b[0].x + c1 * b[1].x + c2 * b[2].x + c3 * b[3].x,
    y: c0 * b[0].y + c1 * b[1].y + c2 * b[2].y + c3 * b[3].y,
  };
}

function bezier1(b: Bez, t: number): Point {
  const mt = 1 - t;
  const d0 = sub(b[1], b[0]);
  const d1 = sub(b[2], b[1]);
  const d2 = sub(b[3], b[2]);
  return mul(add(add(mul(d0, mt * mt), mul(d1, 2 * mt * t)), mul(d2, t * t)), 3);
}

function bezier2(b: Bez, t: number): Point {
  const mt = 1 - t;
  const e0 = add(sub(b[2], mul(b[1], 2)), b[0]);
  const e1 = add(sub(b[3], mul(b[2], 2)), b[1]);
  return mul(add(mul(e0, mt), mul(e1, t)), 6);
}

function chordLengthParameterize(pts: readonly Point[], first: number, last: number): number[] {
  const u: number[] = [0];
  for (let i = first + 1; i <= last; i++) u.push(u[u.length - 1]! + dist(pts[i]!, pts[i - 1]!));
  const total = u[u.length - 1]!;
  if (!(total > 0)) return u.map((_, i) => i / Math.max(u.length - 1, 1));
  return u.map((x) => x / total);
}

/** 制御点ハンドルの長さの上限 (弦長に対する倍率)。なめらかな曲線でも 1 を大きく超えることは稀 */
const MAX_HANDLE_RATIO = 2;

function generateBezier(
  pts: readonly Point[],
  first: number,
  last: number,
  u: readonly number[],
  t1: Point,
  t2: Point,
): Bez {
  const p0 = pts[first]!;
  const p3 = pts[last]!;
  let c00 = 0;
  let c01 = 0;
  let c11 = 0;
  let x0 = 0;
  let x1 = 0;
  for (let i = 0; i <= last - first; i++) {
    const t = u[i]!;
    const mt = 1 - t;
    const b0 = mt * mt * mt;
    const b1 = 3 * t * mt * mt;
    const b2 = 3 * t * t * mt;
    const b3 = t * t * t;
    const a0 = mul(t1, b1);
    const a1 = mul(t2, b2);
    c00 += dot(a0, a0);
    c01 += dot(a0, a1);
    c11 += dot(a1, a1);
    const tmp = sub(pts[first + i]!, add(mul(p0, b0 + b1), mul(p3, b2 + b3)));
    x0 += dot(a0, tmp);
    x1 += dot(a1, tmp);
  }
  const detC = c00 * c11 - c01 * c01;
  const detCX = c00 * x1 - c01 * x0;
  const detXC = x0 * c11 - x1 * c01;
  const alphaL = Math.abs(detC) < 1e-12 ? 0 : detXC / detC;
  const alphaR = Math.abs(detC) < 1e-12 ? 0 : detCX / detC;
  const segLength = dist(p3, p0);
  const eps = 1e-6 * segLength;
  // 急な折り返し・微小な弦長では連立方程式がほぼ特異になり、解 (ハンドル長) が発散して、制御点が画面外まで
  // 吹っ飛ぶことがある (誤差のチェックは標本点でしか測らないのですり抜ける)。非有限・負・弦長の
  // MAX_HANDLE_RATIO 倍を超える解は棄却し、Wu/Barsky の弦長/3 に落とす (誤差が大きければ呼び出し側が分割する)。
  const maxHandle = segLength * MAX_HANDLE_RATIO;
  if (!Number.isFinite(alphaL) || !Number.isFinite(alphaR) || alphaL < eps || alphaR < eps || alphaL > maxHandle || alphaR > maxHandle) {
    const d = segLength / 3;
    return [p0, add(p0, mul(t1, d)), add(p3, mul(t2, d)), p3];
  }
  return [p0, add(p0, mul(t1, alphaL)), add(p3, mul(t2, alphaR)), p3];
}

function newtonRaphson(b: Bez, p: Point, u: number): number {
  const d = sub(bezierAt(b, u), p);
  const q1 = bezier1(b, u);
  const q2 = bezier2(b, u);
  const num = dot(d, q1);
  const den = dot(q1, q1) + dot(d, q2);
  return Math.abs(den) < 1e-12 ? u : u - num / den;
}

function reparameterize(
  pts: readonly Point[],
  first: number,
  last: number,
  u: readonly number[],
  b: Bez,
): number[] {
  const out: number[] = [];
  for (let i = first; i <= last; i++) out.push(newtonRaphson(b, pts[i]!, u[i - first]!));
  return out;
}

/** 二乗距離の最大値と、その点のインデックス (分割点)。 */
function computeMaxError(
  pts: readonly Point[],
  first: number,
  last: number,
  b: Bez,
  u: readonly number[],
): { maxDist: number; split: number } {
  let split = Math.floor((last - first + 1) / 2) + first;
  let maxDist = 0;
  for (let i = first + 1; i < last; i++) {
    const p = bezierAt(b, u[i - first]!);
    const v = sub(p, pts[i]!);
    const d = dot(v, v);
    if (d >= maxDist) {
      maxDist = d;
      split = i;
    }
  }
  return { maxDist, split };
}

function centerTangent(pts: readonly Point[], c: number): Point {
  const v1 = sub(pts[c - 1]!, pts[c]!);
  const v2 = sub(pts[c]!, pts[c + 1]!);
  const t = norm(mul(add(v1, v2), 0.5));
  return len(t) > 0 ? t : norm(v1);
}

const MAX_ITERATIONS = 4;

function fitCubic(
  pts: readonly Point[],
  first: number,
  last: number,
  t1: Point,
  t2: Point,
  errorSq: number,
  out: Bez[],
): void {
  const n = last - first + 1;
  if (n === 2) {
    const d = dist(pts[last]!, pts[first]!) / 3;
    out.push([pts[first]!, add(pts[first]!, mul(t1, d)), add(pts[last]!, mul(t2, d)), pts[last]!]);
    return;
  }
  let u = chordLengthParameterize(pts, first, last);
  let bez = generateBezier(pts, first, last, u, t1, t2);
  let { maxDist, split } = computeMaxError(pts, first, last, bez, u);
  if (maxDist < errorSq) {
    out.push(bez);
    return;
  }
  if (maxDist < errorSq * 4) {
    for (let i = 0; i < MAX_ITERATIONS; i++) {
      u = reparameterize(pts, first, last, u, bez);
      bez = generateBezier(pts, first, last, u, t1, t2);
      ({ maxDist, split } = computeMaxError(pts, first, last, bez, u));
      if (maxDist < errorSq) {
        out.push(bez);
        return;
      }
    }
  }
  const tc = centerTangent(pts, split);
  fitCubic(pts, first, split, t1, tc, errorSq, out);
  fitCubic(pts, split, last, mul(tc, -1), t2, errorSq, out);
}

/** 点列の先頭から、距離 minDist 以上離れた最初の点への単位方向。区間内だけを見る。 */
function forwardTangent(pts: readonly Point[], minDist: number): Point {
  for (let j = 1; j < pts.length; j++) {
    if (dist(pts[0]!, pts[j]!) >= minDist || j === pts.length - 1) return norm(sub(pts[j]!, pts[0]!));
  }
  return { x: 0, y: 0 };
}

function backwardTangent(pts: readonly Point[], minDist: number): Point {
  const e = pts.length - 1;
  for (let j = e - 1; j >= 0; j--) {
    if (dist(pts[e]!, pts[j]!) >= minDist || j === 0) return norm(sub(pts[j]!, pts[e]!));
  }
  return { x: 0, y: 0 };
}

export interface FitOptions {
  /** コーナーとみなす進行方向の折れ角 [度] (既定 55) */
  cornerAngleDeg?: number;
  /**
   * 裏返りループとして切り落としてよい大きさの上限 [EM] (外接矩形の長い方の辺)。ストローク幅の数倍を渡す。
   * 省略すると大きさは制限しない (頂点数・周長の制限は常に効く)。
   */
  maxLoopSize?: number;
}

function dedupeClosed(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || dist(p, last) > 1e-9) out.push({ x: p.x, y: p.y });
  }
  while (out.length > 1 && dist(out[0]!, out[out.length - 1]!) <= 1e-9) out.pop();
  return out;
}

/** 各頂点の折れ角 (進行方向の変化量, ラジアン)。前後 window 以上離れた点との方向で測る。 */
function turningAngles(pts: readonly Point[], window: number): number[] {
  const n = pts.length;
  const ahead = (i: number): Point => {
    let k = 1;
    while (k < n - 1 && dist(pts[i]!, pts[(i + k) % n]!) < window) k++;
    return pts[(i + k) % n]!;
  };
  const behind = (i: number): Point => {
    let k = 1;
    while (k < n - 1 && dist(pts[i]!, pts[(i - k + n * 2) % n]!) < window) k++;
    return pts[(i - k + n * 2) % n]!;
  };
  return pts.map((p, i) => {
    const a = norm(sub(p, behind(i)));
    const b = norm(sub(ahead(i), p));
    return Math.acos(clamp(dot(a, b), -1, 1));
  });
}

function detectCorners(pts: readonly Point[], tolerance: number, angleDeg: number): number[] {
  const n = pts.length;
  const angles = turningAngles(pts, Math.max(tolerance * 2, 2));
  const thr = (angleDeg * Math.PI) / 180;
  const corners: number[] = [];
  for (let i = 0; i < n; i++) {
    if (angles[i]! < thr) continue;
    let keep = true;
    for (let d = -2; d <= 2 && keep; d++) {
      if (d === 0) continue;
      const j = (i + d + n) % n;
      if (angles[j]! > angles[i]! || (angles[j]! === angles[i]! && j < i)) keep = false;
    }
    if (keep) corners.push(i);
  }
  return corners;
}

function isStraight(b: Bez, tolerance: number): boolean {
  const d = sub(b[3], b[0]);
  const l = len(d);
  if (!(l > 1e-9)) return false;
  const off = (p: Point): number => Math.abs((p.x - b[0].x) * d.y - (p.y - b[0].y) * d.x) / l;
  return off(b[1]) <= tolerance * 0.1 && off(b[2]) <= tolerance * 0.1;
}

/**
 * 閉じたポリゴン点列 → 閉じたパス (M, C, L, Z)。tolerance は点列と同じ単位 (EM 論理単位)。
 * 3 点未満の退化入力は、そのまま折れ線として閉じる。
 */
export function fitClosedPolygon(
  points: readonly Point[],
  tolerance: number,
  opts: FitOptions = {},
): PathCommand[] {
  const pts = dedupeClosed(points);
  const n = pts.length;
  if (n === 0) return [];
  const M = (p: Point): PathCommand => ({ type: 'M', x: round3(p.x), y: round3(p.y) });
  if (n < 3) return [M(pts[0]!), ...pts.slice(1).map((p): PathCommand => ({ type: 'L', x: round3(p.x), y: round3(p.y) })), { type: 'Z' }];

  const tol = Number.isFinite(tolerance) && tolerance > 0 ? tolerance : 0.8;
  const errorSq = tol * tol;
  const minDist = Math.max(tol * 1.5, 1e-6);

  // 区切り点: コーナー (折れ目) と、滑らかな区切り (コーナーが 0/1 個のときの退化回避)
  type Brk = { index: number; smooth: boolean };
  const corners = detectCorners(pts, tol, opts.cornerAngleDeg ?? 55);
  const breaks: Brk[] = corners.map((index) => ({ index, smooth: false }));
  if (corners.length < 2) {
    const anchor = corners.length === 1 ? corners[0]! : 0;
    let far = anchor;
    let best = -1;
    for (let i = 0; i < n; i++) {
      const d = dist(pts[i]!, pts[anchor]!);
      if (d > best) {
        best = d;
        far = i;
      }
    }
    if (corners.length === 0) breaks.push({ index: 0, smooth: true });
    breaks.push({ index: far, smooth: true });
    breaks.sort((a, b) => a.index - b.index);
  }

  const central = (i: number): Point => {
    let kf = 1;
    while (kf < n - 1 && dist(pts[i]!, pts[(i + kf) % n]!) < minDist) kf++;
    let kb = 1;
    while (kb < n - 1 && dist(pts[i]!, pts[(i - kb + n * 2) % n]!) < minDist) kb++;
    const f = norm(sub(pts[(i + kf) % n]!, pts[i]!));
    const b = norm(sub(pts[i]!, pts[(i - kb + n * 2) % n]!));
    const t = norm(add(f, b));
    return len(t) > 0 ? t : f;
  };

  const curves: Bez[] = [];
  for (let k = 0; k < breaks.length; k++) {
    const a = breaks[k]!;
    const b = breaks[(k + 1) % breaks.length]!;
    const span = (b.index - a.index + n) % n || n;
    const sec: Point[] = [];
    for (let s = 0; s <= span; s++) sec.push(pts[(a.index + s) % n]!);
    const t1 = a.smooth ? central(a.index) : forwardTangent(sec, minDist);
    const t2 = b.smooth ? mul(central(b.index), -1) : backwardTangent(sec, minDist);
    fitCubic(sec, 0, sec.length - 1, t1, t2, errorSq, curves);
  }

  const cmds: PathCommand[] = [M(pts[breaks[0]!.index]!)];
  for (const c of curves) {
    if (isStraight(c, tol)) cmds.push({ type: 'L', x: round3(c[3].x), y: round3(c[3].y) });
    else
      cmds.push({
        type: 'C',
        cp1x: round3(c[1].x),
        cp1y: round3(c[1].y),
        cp2x: round3(c[2].x),
        cp2y: round3(c[2].y),
        x: round3(c[3].x),
        y: round3(c[3].y),
      });
  }
  cmds.push({ type: 'Z' });
  return cmds;
}

/** 輪郭 (M, L, C, Z) を、最大間隔 maxStep ごとの折れ線に展開する。閉じた単一サブパスを想定。 */
export function flattenOutline(cmds: readonly PathCommand[], maxStep = 2): Point[] {
  const out: Point[] = [];
  let cur: Point | null = null;
  const step = Number.isFinite(maxStep) && maxStep > 0 ? maxStep : 2;
  for (const c of cmds) {
    if (c.type === 'M' || c.type === 'L') {
      cur = { x: c.x, y: c.y };
      out.push(cur);
    } else if (c.type === 'C' && cur) {
      const b: Bez = [cur, { x: c.cp1x, y: c.cp1y }, { x: c.cp2x, y: c.cp2y }, { x: c.x, y: c.y }];
      const polyLen = dist(b[0], b[1]) + dist(b[1], b[2]) + dist(b[2], b[3]);
      const steps = clamp(Math.ceil(polyLen / step), 2, 64);
      for (let k = 1; k <= steps; k++) out.push(k === steps ? b[3] : bezierAt(b, k / steps));
      cur = b[3];
    }
  }
  return out;
}

/**
 * 閉じた輪郭を、許容誤差 tolerance (EM 単位) 内で最小点数の M/L/C/Z へ簡略化する。
 * 閉じていない・空の入力はそのまま返す。
 */
export function simplifyOutline(cmds: readonly PathCommand[], tolerance: number, opts: FitOptions = {}): PathCommand[] {
  const first = cmds[0];
  const last = cmds[cmds.length - 1];
  if (!first || first.type !== 'M' || !last || last.type !== 'Z') return cmds.slice();
  // 太字化などで輪郭が裏返ってできた逆向きの小ループを取り除いてから、フィッティングする。
  // (フィッティング後の再チェック・再フィットは、輪郭を許容誤差以上に動かすことがあったため行わない。HANDOFF 参照)
  const polygon = removeInvertedLoops(flattenOutline(cmds, Math.max(Math.min(tolerance, 2), 0.25)), 64, 0.1, { maxSize: opts.maxLoopSize });
  return fitClosedPolygon(polygon, tolerance, opts);}
