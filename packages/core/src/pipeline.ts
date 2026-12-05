import { computeWidths, type ComputeWidthsOptions } from './dynamics';
import { filterPoints } from './filter';
import { buildOutline } from './outline';
import { inputScale, screenWidthToEm } from './scale';
import { sampleCenterline } from './spline';
import type { PathCommand, RawPoint, StrokeOptions } from './types';

/**
 * rawPoints + options → 閉じた輪郭。非破壊リビルドの入口 (SPEC §0-3)。
 *
 * 速度・最小距離間引き・線幅はすべて **入力時の CSS px 空間**で評価し (inputScale = canvasPx / 1000)、
 * そのあと中心線と幅を EM 論理座標へ変換して輪郭を作る。縮小表示された EM 空間のまま
 * dist/dt を取ると、モバイル画面で速度が数倍に誇張されて書きづらくなるため。
 *
 * 純関数で、入力は変更しない。生入力が空なら [] (描くべき輪郭がない)。
 * `final: false` は描画中プレビュー (Rococo の終端抜きを掛けない)。
 * simplifyTolerance による最小点数化は Step 3 の fitting.ts で後段に追加する。
 */
export function buildStrokeOutline(
  raw: readonly RawPoint[],
  options: StrokeOptions,
  opts: ComputeWidthsOptions = {},
): PathCommand[] {
  const s = inputScale(options.canvasPx);
  const px = raw.map((p) => ({ ...p, x: p.x * s, y: p.y * s }));
  const filtered = filterPoints(px, { minDist: options.minDist, smoothing: options.smoothing });
  if (filtered.length === 0) return [];
  const widthsPx = computeWidths(filtered, options, opts);
  const centerEm = filtered.map((p) => ({ x: p.x / s, y: p.y / s }));
  const widthsEm = widthsPx.map((w) => screenWidthToEm(w, options.canvasPx));
  const centerline = sampleCenterline(centerEm, widthsEm);
  return buildOutline(centerline.points, centerline.widths);
}
