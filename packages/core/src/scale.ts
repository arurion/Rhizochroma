import { EM_SIZE } from './types';

/** canvasPx が不正 (0 以下・非有限) なら 1 (px と EM が 1:1) として扱う。 */
export function inputScale(canvasPx: number): number {
  return Number.isFinite(canvasPx) && canvasPx > 0 ? canvasPx / EM_SIZE : 1;
}

/**
 * 画面上の幅 [px] を EM 論理単位へ変換する。canvasPx が不正なら変換しない (Lean: canvasPx = 0 → w)。
 * 正の幅は常に正の幅へ写る。
 */
export function screenWidthToEm(widthPx: number, canvasPx: number): number {
  if (!(Number.isFinite(canvasPx) && canvasPx > 0)) return widthPx;
  return (widthPx * EM_SIZE) / canvasPx;
}

/**
 * Lean `screenWidthToEm` (自然数・切り上げ) をそのまま写したもの。
 * 定理15: 1 ≤ w ならば結果も 1 以上 (線幅が整数化で消えない)。
 */
export function screenWidthToEmInt(w: number, canvasPx: number): number {
  if (canvasPx === 0) return w;
  return Math.floor((w * 1000 + canvasPx - 1) / canvasPx);
}
