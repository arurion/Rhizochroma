import { clamp, lerp, smoothstep } from './math';
import type { PresetName, RawPoint, StrokeOptions } from './types';

export const MIN_WIDTH_ABSOLUTE = 1;
export const DEFAULT_BASE_WIDTH = 36;
export const DEFAULT_PRESSURE_SENSITIVITY = 0.6;

/** Lean: ewmaBrush / ewmaPenFall / ewmaPenRise。入力が [0,1] なら出力も [0,1]。 */
export const ewmaBrush = (prev: number, curr: number): number => (6 * prev + curr) / 7;
export const ewmaPenFall = (prev: number, curr: number): number => (prev + curr) / 2;
export const ewmaPenRise = (prev: number, curr: number): number => (4 * prev + curr) / 5;

export interface WidthBounds {
  minWidth: number;
  maxWidth: number;
}

export function sanitizeBaseWidth(baseWidth: number): number {
  return Number.isFinite(baseWidth) && baseWidth > 0 ? baseWidth : DEFAULT_BASE_WIDTH;
}

/** Lean: clampNat_bounds — 常に 0 < minWidth ≤ maxWidth。 */
export function widthBounds(baseWidth: number): WidthBounds {
  const base = sanitizeBaseWidth(baseWidth);
  const minWidth = Math.max(MIN_WIDTH_ABSOLUTE, base * 0.1);
  const maxWidth = Math.max(minWidth, base * 2.5);
  return { minWidth, maxWidth };
}

export function clampWidth(w: number, b: WidthBounds): number {
  return clamp(w, b.minWidth, b.maxWidth);
}

/**
 * 各点の移動速度 v = Δs / Δt。単位は「EM 論理単位 / 秒」(t は ms)。
 * Δt ≤ 0 のときは v = 0 (SPEC §2.2)。先頭点も v = 0。
 */
export function pointVelocities(points: readonly RawPoint[]): number[] {
  const v: number[] = new Array<number>(points.length).fill(0);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const dt = b.t - a.t;
    v[i] = dt > 0 ? (Math.hypot(b.x - a.x, b.y - a.y) / dt) * 1000 : 0;
  }
  return v;
}

/** 各点の正規化累積弧長 (0..1)。全長 0 (単点・全点同一) のときは全て 0.5。 */
export function arcFractions(points: readonly RawPoint[]): number[] {
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    cum.push(cum[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y));
  }
  const total = cum[cum.length - 1] ?? 0;
  if (!(total > 0)) return cum.map(() => 0.5);
  return cum.map((c) => c / total);
}

/**
 * 始点・終点テーパー包絡。s は正規化弧長、floor は先端での最小係数。
 * startTaper / endTaper はストローク全長に対する割合。
 */
export function taperEnvelope(s: number, startTaper: number, endTaper: number, floor: number): number {
  let e = 1;
  if (startTaper > 0 && s < startTaper) e = Math.min(e, lerp(floor, 1, smoothstep(s / startTaper)));
  if (endTaper > 0 && s > 1 - endTaper) e = Math.min(e, lerp(floor, 1, smoothstep((1 - s) / endTaper)));
  return e;
}

/**
 * 筆圧が「使える」か。2 点以上で値があり、実際に変動している場合のみ true。
 * マウスやタッチは筆圧が一定 (0.5 や 1) で返ることが多く、それで太さが変わらないようにする。
 */
export function hasUsablePressure(points: readonly RawPoint[]): boolean {
  let min = Infinity;
  let max = -Infinity;
  let count = 0;
  for (const pt of points) {
    if (typeof pt.p === 'number' && Number.isFinite(pt.p)) {
      min = Math.min(min, pt.p);
      max = Math.max(max, pt.p);
      count++;
    }
  }
  return count >= 2 && max - min >= 0.02;
}

type WidthOptions = Pick<StrokeOptions, 'baseWidth' | 'startTaper' | 'endTaper'> & {
  pressureSensitivity?: number;
};

/**
 * プリセットごとの線幅列を返す。戻り値は常に [minWidth, maxWidth] 内 (minWidth > 0)。
 *
 * - Velvet : 低速で太く速いと細い (SPEC §2.2 の式どおり) + 始点/終点テーパー
 * - Meteor : 速いと太い。減衰は即応、増加は緩やか (非対称 EWMA)
 * - Rococo : 停止溜め (Dwell) と強めの入り抜き。テーパーの先端係数は Velvet より小さい
 * - Cobalt : 速度・テーパー・筆圧に関係なく一定
 *
 * Meteor / Rococo の幅の写像、および Velvet・Rococo のテーパー先端係数は SPEC に数式がないため
 * 実装側の選択 (docs/HANDOFF.md に記録)。
 */
export function computeWidths(
  points: readonly RawPoint[],
  preset: PresetName,
  options: WidthOptions,
): number[] {
  const n = points.length;
  if (n === 0) return [];
  const base = sanitizeBaseWidth(options.baseWidth);
  const bounds = widthBounds(base);
  if (preset === 'Cobalt') return points.map(() => clampWidth(base, bounds));

  const v = pointVelocities(points);
  const s = arcFractions(points);
  const st = clamp(Number.isFinite(options.startTaper) ? options.startTaper : 0, 0, 1);
  const et = clamp(Number.isFinite(options.endTaper) ? options.endTaper : 0, 0, 1);
  const sens = clamp(options.pressureSensitivity ?? DEFAULT_PRESSURE_SENSITIVITY, 0, 1);
  const usePressure = hasUsablePressure(points);

  const widths: number[] = [];
  let alpha = 0;
  for (let i = 0; i < n; i++) {
    const speed = v[i]!;
    let w: number;
    switch (preset) {
      case 'Velvet': {
        const r = clamp(speed / 3000, 0, 1);
        const c = clamp(2 * r ** 3 - 5 * r ** 2 + 4 * r, 0, 1);
        alpha = ewmaBrush(alpha, c);
        w = base * (0.3 + 1.4 * (0.5 * Math.cos(alpha * Math.PI) + 0.5));
        w *= taperEnvelope(s[i]!, st, et, 0.6);
        break;
      }
      case 'Meteor': {
        const r = clamp(speed / 2500, 0, 1);
        const c = r ** 1.5;
        alpha = c < alpha ? ewmaPenFall(alpha, c) : ewmaPenRise(alpha, c);
        w = base * (0.5 + 1.0 * alpha);
        break;
      }
      case 'Rococo': {
        const slow = 1 - clamp(speed / 1200, 0, 1);
        alpha = ewmaBrush(alpha, slow);
        w = base * (0.8 + 0.6 * alpha);
        w *= taperEnvelope(s[i]!, st, et, 0.2);
        break;
      }
    }
    const pr = points[i]!.p;
    if (usePressure && typeof pr === 'number' && Number.isFinite(pr)) {
      w *= lerp(1, 0.5 + clamp(pr, 0, 1), sens);
    }
    widths.push(clampWidth(w, bounds));
  }
  return widths;
}
