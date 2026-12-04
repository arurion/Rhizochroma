import { computeWidths } from './dynamics';
import { filterPoints } from './filter';
import { buildOutline } from './outline';
import { sampleCenterline } from './spline';
import type { PathCommand, PresetName, RawPoint, StrokeOptions } from './types';

/**
 * rawPoints + preset + options → 閉じた輪郭。非破壊リビルドの入口 (SPEC §0-3)。
 * 純関数で、入力は変更しない。生入力が空なら [] (描くべき輪郭がない)。
 * simplifyTolerance による最小点数化は Step 3 の fitting.ts で後段に追加する。
 */
export function buildStrokeOutline(
  raw: readonly RawPoint[],
  preset: PresetName,
  options: StrokeOptions,
): PathCommand[] {
  const filtered = filterPoints(raw, { minDist: options.minDist, smoothing: options.smoothing });
  if (filtered.length === 0) return [];
  const widths = computeWidths(filtered, preset, options);
  const centerline = sampleCenterline(filtered, widths);
  return buildOutline(centerline.points, centerline.widths);
}
