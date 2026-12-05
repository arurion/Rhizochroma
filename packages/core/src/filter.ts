import { clamp } from './math';
import type { RawPoint } from './types';

export const SMOOTHING_MIN = 1;
export const SMOOTHING_MAX = 20;
/** 最小移動距離の既定値。座標系と同じ単位 (pipeline からは px で呼ばれる)。 */
export const DEFAULT_MIN_DIST = 1.0;

export interface FilterOptions {
  minDist: number;
  smoothing: number;
}

export function sanitizeSmoothing(n: number): number {
  if (!Number.isFinite(n)) return SMOOTHING_MIN;
  return clamp(Math.round(n), SMOOTHING_MIN, SMOOTHING_MAX);
}

/** SPEC §2.1-1: 非有限値と、直前イベントと (x, y, t) が完全一致する点を除外する。 */
export function dropInvalidAndDuplicates(raw: readonly RawPoint[]): RawPoint[] {
  const out: RawPoint[] = [];
  for (const p of raw) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.t)) continue;
    const prev = out[out.length - 1];
    if (prev !== undefined && prev.x === p.x && prev.y === p.y && prev.t === p.t) continue;
    out.push({ ...p });
  }
  return out;
}

/** SPEC §2.1-2: 直前採用点とのユークリッド距離が minDist 未満の点を除外する (始点は常に採用)。 */
export function dropShortSteps(points: readonly RawPoint[], minDist: number): RawPoint[] {
  const d = Number.isFinite(minDist) ? Math.max(0, minDist) : DEFAULT_MIN_DIST;
  const out: RawPoint[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last === undefined || Math.hypot(p.x - last.x, p.y - last.y) >= d) out.push(p);
  }
  return out;
}

/**
 * SPEC §2.1-3: 直近最大 N 点の (x, y) 平均 (可変ウィンドウ)。
 * t, p は各点自身の値を保つ。先頭は窓が 1 点なので元座標のまま。
 */
export function movingAverage(points: readonly RawPoint[], n: number): RawPoint[] {
  const win = sanitizeSmoothing(n);
  const sx: number[] = [0];
  const sy: number[] = [0];
  for (const p of points) {
    sx.push(sx[sx.length - 1]! + p.x);
    sy.push(sy[sy.length - 1]! + p.y);
  }
  return points.map((p, i) => {
    const from = Math.max(0, i - win + 1);
    const count = i - from + 1;
    return { ...p, x: (sx[i + 1]! - sx[from]!) / count, y: (sy[i + 1]! - sy[from]!) / count };
  });
}

/**
 * 入力点列の正規化: 重複除外 → 最小移動距離間引き → 移動平均。
 * 平滑化で終端が手前に引っ込まないよう、終点だけは採用した最後の生入力点へスナップする。
 * 入力配列は変更しない (rawPoints は非破壊の源泉データ)。
 */
export function filterPoints(raw: readonly RawPoint[], opts: FilterOptions): RawPoint[] {
  const kept = dropShortSteps(dropInvalidAndDuplicates(raw), opts.minDist);
  if (kept.length <= 1) return kept;
  if (sanitizeSmoothing(opts.smoothing) === 1) return kept;
  const smoothed = movingAverage(kept, opts.smoothing);
  smoothed[smoothed.length - 1] = { ...kept[kept.length - 1]! };
  return smoothed;
}
