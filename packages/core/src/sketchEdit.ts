/**
 * スケッチベースの曲線部分修正 (SPEC §3.3-A, 旧 Adobe 特許 US6208355B1: 期間満了)。
 *
 * 既存ストロークの一部を、新しく描いた軌跡で描き直す。非破壊の源泉データ (rawPoints) の書き換えとして働き、
 * 元の筆の強弱を保つために、全点へ線幅 `w` を固定してから区間を置き換える。
 *   1. 既存ストロークの幅を、いまのペン設定で計算して弧長で各点へ固定する (pinWidths)。
 *   2. 新しい軌跡の始点・終点に最も近い、既存ストローク上の弧長位置 [s0, s1] を求める
 *      (始点の方が終点より後ろなら、新しい軌跡を反転する)。
 *   3. [s0, s1] の内側の点を新しい軌跡の点で置き換える。新しい点の時刻は元の区間の時間幅を弧長比で、
 *      幅は元の区間の幅 w_old(u) (u ∈ [0,1]) を弧長比で線形補間して与える。
 *   4. 結合境界や軌跡の中にできた重複点 (距離がほぼ 0) を取り除き、時刻を単調増加にそろえる。
 * 純関数。入力は変更しない。
 *
 * 修正できない軌跡は、理由つきで拒否する (trySketchEdit):
 *   - 'too-few': 点が足りない / 非有限
 *   - 'too-far': 新しい軌跡の始点または終点が、元の線から離れすぎている (別の線を描いたとみなす)
 *   - 'same-spot': 始点と終点が元の線のほぼ同じ場所に対応する (置き換える区間が無い)
 */
import { computeWidths } from './dynamics';
import { filterPoints } from './filter';
import { clamp } from './math';
import { inputScale } from './scale';
import { MAX_WIDTH_PX, MIN_WIDTH_PX, hasPinnedWidths, type Point, type RawPoint, type StrokeOptions } from './types';

const isFinitePoint = (p: RawPoint): boolean => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.t);
const clampW = (w: number): number => clamp(w, MIN_WIDTH_PX, MAX_WIDTH_PX);

/** 累積弧長 (先頭は 0) */
export function cumulativeLength(points: readonly Point[]): number[] {
  const s: number[] = [];
  for (let i = 0; i < points.length; i++) s.push(i === 0 ? 0 : s[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  return s;
}

/** xs (昇順) に対する ys の区間線形補間。範囲外は端の値。 */
export function interpolateAt(xs: readonly number[], ys: readonly number[], x: number): number {
  const n = xs.length;
  if (n === 0) return 0;
  if (n === 1 || x <= xs[0]!) return ys[0]!;
  if (x >= xs[n - 1]!) return ys[n - 1]!;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! <= x) lo = mid;
    else hi = mid;
  }
  const span = xs[hi]! - xs[lo]!;
  return span <= 0 ? ys[hi]! : ys[lo]! + ((ys[hi]! - ys[lo]!) * (x - xs[lo]!)) / span;
}

/** 折れ線 pts 上で点 q に最も近い位置の弧長 s と、その距離 dist。S は pts の累積弧長。 */
export function nearestOnPolyline(pts: readonly Point[], S: readonly number[], q: Point): { s: number; dist: number } {
  let best = Infinity;
  let bestS = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[Math.min(i + 1, pts.length - 1)]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? clamp(((q.x - a.x) * dx + (q.y - a.y) * dy) / len2, 0, 1) : 0;
    const d = Math.hypot(q.x - (a.x + dx * t), q.y - (a.y + dy * t));
    if (d < best) {
      best = d;
      bestS = S[i]! + (S[Math.min(i + 1, pts.length - 1)]! - S[i]!) * t;
    }
  }
  return { s: bestS, dist: best };
}

/** 折れ線 pts 上で点 q に最も近い位置の弧長。S は pts の累積弧長。 */
export function nearestArcLength(pts: readonly Point[], S: readonly number[], q: Point): number {
  return nearestOnPolyline(pts, S, q).s;
}

/**
 * 全点に線幅 w [px] を固定する。いまのペン設定 (weightDelta は除く: 後で足される) で計算した幅を、
 * 弧長の比で各生入力点へ割り当てる。すでに固定済みなら複製を返す。幅を決められなければ (有効な点が無い) そのまま。
 */
export function pinWidths(raw: readonly RawPoint[], options: StrokeOptions): RawPoint[] {
  if (hasPinnedWidths(raw)) return raw.map((p) => ({ ...p }));
  const s = inputScale(options.canvasPx);
  const px = raw.map(({ w: _w, ...p }) => ({ ...p, x: p.x * s, y: p.y * s }));
  const filtered = filterPoints(px, { minDist: options.minDist, smoothing: options.smoothing });
  if (filtered.length === 0) return raw.map((p) => ({ ...p }));
  const widths = computeWidths(filtered, { ...options, weightDelta: 0 }, { final: true });
  const Lf = cumulativeLength(filtered);
  const Lr = cumulativeLength(raw);
  const totalF = Lf[Lf.length - 1]!;
  const totalR = Lr[Lr.length - 1]!;
  const fracF = Lf.map((v) => (totalF > 0 ? v / totalF : 0));
  return raw.map((p, i) => ({ ...p, w: clampW(totalF > 0 && totalR > 0 ? interpolateAt(fracF, widths, Lr[i]! / totalR) : widths[0]!) }));
}

/** 重複点とみなす距離 [EM] */
export const DUPLICATE_EPS = 0.05;

/**
 * 新しい軌跡の始点・終点が、元の線から離れていてよい上限 [EM]。入力 px で max(48, baseWidth × 2.5) 相当。
 * (これより離れると、元の線へ無理につなぐ「ワープ」になる)
 */
export function sketchSnapDistance(options: StrokeOptions): number {
  return Math.max(48, options.baseWidth * 2.5) / inputScale(options.canvasPx);
}

/** 置き換える区間の最小の長さ [EM]。入力 px で 6 相当 (これ未満は区間ではなく、同じ場所への吸着) */
export function sketchMinSpan(options: StrokeOptions): number {
  return Math.max(1e-6, 6 / inputScale(options.canvasPx));
}

/**
 * 直前の点と重なる点 (距離 < eps) を取り除き、時刻を単調増加 (厳密) にそろえる。
 * 同じ時刻・同じ座標の点ができると、速度の計算 (距離 / 時間) が 0 / 0 になるため。
 */
export function dedupeRawPoints(points: readonly RawPoint[], eps: number = DUPLICATE_EPS): RawPoint[] {
  const out: RawPoint[] = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < eps) continue;
    out.push(prev && p.t <= prev.t ? { ...p, t: prev.t + 1 } : { ...p });
  }
  return out;
}

export type SketchFailure = 'too-few' | 'too-far' | 'same-spot';
export type SketchOutcome = ({ ok: true } & SketchEditResult) | { ok: false; reason: SketchFailure };

export interface SketchEditResult {
  /** 置き換え後の生入力点 (全点に w が固定されている) */
  rawPoints: RawPoint[];
  /** 置き換えた既存ストローク上の弧長区間 [s0, s1] (EM) */
  range: [number, number];
}

/**
 * 既存ストローク `raw` の一部を、新しい軌跡 `patch` で置き換える。理由つきの結果を返す。
 */
export function trySketchEdit(raw: readonly RawPoint[], options: StrokeOptions, patch: readonly RawPoint[]): SketchOutcome {
  const base = dedupeRawPoints(raw.filter(isFinitePoint), 0);
  if (base.length < 2) return { ok: false, reason: 'too-few' };
  let np = dedupeRawPoints(patch.filter(isFinitePoint));
  if (np.length < 2) return { ok: false, reason: 'too-few' };

  const pinned = pinWidths(base, options);
  const S = cumulativeLength(pinned);
  const snap = sketchSnapDistance(options);
  const a = nearestOnPolyline(pinned, S, np[0]!);
  const b = nearestOnPolyline(pinned, S, np[np.length - 1]!);
  if (a.dist > snap || b.dist > snap) return { ok: false, reason: 'too-far' };
  let sA = a.s;
  let sB = b.s;
  if (sA > sB) {
    np = [...np].reverse(); // 始点が終点より後ろなら、新しい軌跡を反転して向きをそろえる
    [sA, sB] = [sB, sA];
  }
  const s0 = sA;
  const s1 = sB;
  if (s1 - s0 < sketchMinSpan(options)) return { ok: false, reason: 'same-spot' };

  const A = cumulativeLength(np);
  const total = A[A.length - 1]!;
  if (total <= 1e-9) return { ok: false, reason: 'too-few' };

  const times = pinned.map((p) => p.t);
  const widths = pinned.map((p) => p.w!);
  const tStart = interpolateAt(S, times, s0);
  const tEnd = interpolateAt(S, times, s1);
  // 区間の時間幅を弧長比で配る。0 や負になる区間は、1 ms/点 を下限にし、その分だけ後続を後ろへずらす
  const dur = Math.max(tEnd - tStart, np.length - 1);
  const shift = dur - (tEnd - tStart);

  const prefix = pinned.filter((_, i) => S[i]! < s0);
  const suffix = pinned.filter((_, i) => S[i]! > s1).map((p) => ({ ...p, t: p.t + shift }));
  const middle: RawPoint[] = np.map((p, i) => {
    const u = A[i]! / total;
    const pt: RawPoint = { x: p.x, y: p.y, t: tStart + dur * u, w: clampW(interpolateAt(S, widths, s0 + (s1 - s0) * u)) };
    if (typeof p.p === 'number' && Number.isFinite(p.p)) pt.p = p.p;
    return pt;
  });
  // 結合の境界・軌跡の中の重複点を除き、時刻を厳密に単調増加にする
  return { ok: true, rawPoints: dedupeRawPoints([...prefix, ...middle, ...suffix]), range: [s0, s1] };
}

/** 修正できないときは null (理由が要るときは trySketchEdit)。 */
export function sketchEdit(raw: readonly RawPoint[], options: StrokeOptions, patch: readonly RawPoint[]): SketchEditResult | null {
  const r = trySketchEdit(raw, options, patch);
  return r.ok ? { rawPoints: r.rawPoints, range: r.range } : null;
}
