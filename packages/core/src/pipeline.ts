import { computeWidths, type ComputeWidthsOptions } from './dynamics';
import { filterPoints } from './filter';
import { simplifyOutline } from './fitting';
import { buildOutline } from './outline';
import { inputScale, screenWidthToEm } from './scale';
import { sampleCenterline } from './spline';
import type { PathCommand, RawPoint, StrokeOptions } from './types';

/** 切り落としてよい裏返りループの大きさ = 最大線幅 × この倍率 */
export const LOOP_SIZE_PER_WIDTH = 4;

export interface BuildOutlineOptions extends ComputeWidthsOptions {
  /** true で確定後の輪郭を最小点数に簡略化する (既定 false) */
  simplify?: boolean;
}

/**
 * rawPoints + options → 閉じた輪郭。非破壊リビルドの入口 (SPEC §0-3)。
 *
 * 速度・最小距離間引き・線幅はすべて **入力時の CSS px 空間**で評価し (inputScale = canvasPx / 1000)、
 * そのあと中心線と幅を EM 論理座標へ変換して輪郭を作る。縮小表示された EM 空間のまま
 * dist/dt を取ると、モバイル画面で速度が数倍に誇張されて書きづらくなるため。
 *
 * 純関数で、入力は変更しない。生入力が空なら [] (描くべき輪郭がない)。
 * `final: false` は描画中プレビュー (Rococo の終端抜きを掛けない)。
 * `simplify: true` で、最後に Schneider フィッティング (許容誤差 options.simplifyTolerance [EM]) で
 * 最小点数の M/L/C/Z へ簡略化する (確定ストロークの cachedOutline 用。プレビューでは使わない)。
 */
export function buildStrokeOutline(
  raw: readonly RawPoint[],
  options: StrokeOptions,
  opts: BuildOutlineOptions = {},
): PathCommand[] {
  const s = inputScale(options.canvasPx);
  const px = raw.map((p) => ({ ...p, x: p.x * s, y: p.y * s }));
  const filtered = filterPoints(px, { minDist: options.minDist, smoothing: options.smoothing });
  if (filtered.length === 0) return [];
  const widthsPx = computeWidths(filtered, options, opts);
  const centerEm = filtered.map((p) => ({ x: p.x / s, y: p.y / s }));
  const widthsEm = widthsPx.map((w) => screenWidthToEm(w, options.canvasPx));
  const centerline = sampleCenterline(centerEm, widthsEm);
  const outline = buildOutline(centerline.points, centerline.widths);
  // 裏返りループとして切ってよい大きさは、オフセットで生じるものなので最大線幅の数倍まで (それより大きいのは本物の形)
  const maxLoopSize = LOOP_SIZE_PER_WIDTH * Math.max(...widthsEm);
  return opts.simplify ? simplifyOutline(outline, options.simplifyTolerance, { maxLoopSize }) : outline;
}
