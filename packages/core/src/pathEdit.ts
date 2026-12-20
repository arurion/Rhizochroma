/**
 * パスの非破壊編集 (SPEC §3.3.1): 平行移動と、中心線の頂点移動 (針金曲げ・ソフト追従)。
 * どちらも rawPoints の書き換えで、`RawPoint.w` (固定幅) の仕組みを sketchEdit と共有する。
 * 純関数。入力は変更しない。
 */
import { clamp } from './math';
import { cumulativeLength, pinWidths } from './sketchEdit';
import type { Point, RawPoint, StrokeOptions } from './types';

/** 全点を (dx, dy) だけ動かす。時刻・筆圧・固定幅 (w) は変えない (形も速さも同じなので、太さも抜きもそのまま)。 */
export function translateRaw(raw: readonly RawPoint[], dx: number, dy: number): RawPoint[] {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return raw.map((p) => ({ ...p }));
  return raw.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
}

export interface HandleOptions {
  /** 代表点の最大数 (既定 9) */
  maxCount?: number;
  /** 代表点どうしの目安の間隔 [EM] (既定 110) */
  spacing?: number;
}

/**
 * 中心線の代表点 (頂点移動のつまみ) の生入力点の添字。始点と終点を含み、弧長でほぼ等間隔に選ぶ。
 * 点が 2 つ未満なら空。
 */
export function pickHandleIndices(raw: readonly RawPoint[], opts: HandleOptions = {}): number[] {
  const n = raw.length;
  if (n < 2) return [];
  const S = cumulativeLength(raw);
  const total = S[n - 1]!;
  if (!(total > 0)) return [0, n - 1];
  const maxCount = Math.max(2, Math.floor(opts.maxCount ?? 9));
  const spacing = Math.max(1, opts.spacing ?? 110);
  const count = clamp(Math.round(total / spacing) + 1, 2, maxCount);
  const out: number[] = [0];
  for (let k = 1; k < count - 1; k++) {
    const target = (total * k) / (count - 1);
    let best = 0;
    for (let i = 0; i < n; i++) if (Math.abs(S[i]! - target) < Math.abs(S[best]! - target)) best = i;
    if (best !== out[out.length - 1] && best !== n - 1 && best !== 0) out.push(best);
  }
  if (out[out.length - 1] !== n - 1) out.push(n - 1);
  return out;
}

/** 距離に応じた滑らかな重みの減衰 (raised cosine): 0 で 1、radius 以上で 0。両端で傾き 0 なので折れ目 (トゲ) を作らない。 */
export function bendFalloff(distance: number, radius: number): number {
  if (!(radius > 0)) return distance === 0 ? 1 : 0;
  const u = Math.abs(distance) / radius;
  return u >= 1 ? 0 : 0.5 * (1 + Math.cos(Math.PI * u));
}

export interface BendOptions {
  /** 追従する範囲の半径 = 全長 × radiusRatio (既定 0.3)。ただし minRadius 以上、全長 × maxRadiusRatio 以下 */
  radiusRatio?: number;
  /** 追従する範囲の最小半径 [EM] (既定 60)。短い線では maxRadiusRatio の上限が優先される */
  minRadius?: number;
  /**
   * 追従する範囲の最大半径 = 全長 × maxRadiusRatio (既定 0.45)。短い線 (全長が minRadius の 2 倍ほど以下) で、
   * 最小半径が線全体を覆って「片端を曲げたのに反対の端まで動く・中央を曲げたのに両端が動く」のを防ぐ。
   * 0.5 未満なら、端を動かしても反対の端は動かず (距離は全長)、中央を動かしても両端は動かない (距離は全長の半分)。
   */
  maxRadiusRatio?: number;
}

/**
 * 頂点移動の追従半径 [EM]。`max(minRadius, 全長 × radiusRatio)` を、全長 × maxRadiusRatio で頭打ちにする。
 * (全長が約 133 EM を超える線では、これまでどおり `max(60, 0.3 × 全長)`。)
 */
export function bendRadius(total: number, opts: BendOptions = {}): number {
  const raw = Math.max(opts.minRadius ?? 60, (opts.radiusRatio ?? 0.3) * total);
  return Math.min(raw, (opts.maxRadiusRatio ?? 0.45) * total);
}

/**
 * 中心線の頂点移動。`index` の点を (dx, dy) だけ動かし、前後の点は弧長の距離に応じた重み (bendFalloff) で
 * 一緒に動かす (1 点だけがトゲにならない)。移動で速度が変わって線幅が狂わないよう、編集前の太さを
 * `RawPoint.w` に固定してから動かす。添字が範囲外・点が 2 つ未満なら null。
 */
export function bendRaw(raw: readonly RawPoint[], options: StrokeOptions, index: number, dx: number, dy: number, opts: BendOptions = {}): RawPoint[] | null {
  if (raw.length < 2 || !Number.isInteger(index) || index < 0 || index >= raw.length) return null;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const pinned = pinWidths(raw, options);
  const S = cumulativeLength(pinned);
  const radius = bendRadius(S[S.length - 1]!, opts);
  return pinned.map((p, i) => {
    const wgt = i === index ? 1 : bendFalloff(S[i]! - S[index]!, radius);
    return wgt === 0 ? p : { ...p, x: p.x + dx * wgt, y: p.y + dy * wgt };
  });
}

/** 折れ線 pts から点 q までの最短距離 (線そのものをつかむ判定に使う)。点が無ければ Infinity。 */
export function distanceToPolyline(pts: readonly Point[], q: Point): number {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[Math.min(i + 1, pts.length - 1)]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? clamp(((q.x - a.x) * dx + (q.y - a.y) * dy) / len2, 0, 1) : 0;
    best = Math.min(best, Math.hypot(q.x - (a.x + dx * t), q.y - (a.y + dy * t)));
  }
  return best;
}
