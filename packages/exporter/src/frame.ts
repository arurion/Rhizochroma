import type { Stroke } from '@rhizochroma/format';
import { strokeOutline } from './svg';

/** EM 座標 (y 下向き) の長方形。紙・SVG の viewBox に使う。 */
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 通常の文字の紙 = EM スクエア */
export const EM_FRAME: Readonly<Frame> = { x: 0, y: 0, w: 1000, h: 1000 };
/** 大きなグリフ・枠の外へ描くときの、上下左右の余白 [EM] */
export const BLEED_EM = 250;
/** 既に描かれた線の外側に足す余白 [EM] */
const CONTENT_PAD = 20;
/** 紙の一辺の最大 [EM] (バッファの大きさの上限のため) */
export const MAX_FRAME_EM = 20000;

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** ストローク群の輪郭の外接矩形 (ベジェの制御点を含む。実際の輪郭より少し大きいことがある)。点が無ければ null。 */
export function strokesBounds(strokes: readonly Stroke[]): Bounds | null {
  let b: Bounds | null = null;
  const add = (x: number, y: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    b = b ? { minX: Math.min(b.minX, x), minY: Math.min(b.minY, y), maxX: Math.max(b.maxX, x), maxY: Math.max(b.maxY, y) } : { minX: x, minY: y, maxX: x, maxY: y };
  };
  for (const s of strokes) {
    if (!s.visible) continue;
    for (const c of strokeOutline(s)) {
      if (c.type === 'M' || c.type === 'L') add(c.x, c.y);
      else if (c.type === 'C') {
        add(c.cp1x, c.cp1y);
        add(c.cp2x, c.cp2y);
        add(c.x, c.y);
      }
    }
  }
  return b;
}

const clampSpan = (lo: number, hi: number): [number, number] => (hi - lo > MAX_FRAME_EM ? [lo, lo + MAX_FRAME_EM] : [lo, hi]);

/**
 * 作業キャンバス (紙) の範囲。通常は EM スクエア (0 0 1000 1000)。次のいずれかのときは、**横は送り幅まで伸ばし、
 * 上下左右に余白 (BLEED_EM) を足して**、枠の外 (y < 0、y > 1000、送り幅の外) にも描けるようにする:
 *   - `bleed` (「枠の外にも描く」の設定) が有効
 *   - 送り幅が 1000 を超える (﷽ や楔形文字、大きな合字など)
 *   - すでに描かれた線が EM の枠の外にはみ出している (見えなくならないように)
 * 描かれた線は常に範囲に含める。縦の基準 (1000 EM) は変えないので、線の太さ (px → EM) は他の文字と同じ。
 */
export function paperFrame(advanceWidth: number, strokes: readonly Stroke[], bleed: boolean): Frame {
  const W = Math.max(1000, Number.isFinite(advanceWidth) ? advanceWidth : 1000);
  const b = strokesBounds(strokes);
  const outside = b !== null && (b.minX < 0 || b.minY < 0 || b.maxX > W || b.maxY > 1000);
  if (!bleed && W <= 1000 && !outside) return { ...EM_FRAME };
  let x0 = -BLEED_EM;
  let y0 = -BLEED_EM;
  let x1 = W + BLEED_EM;
  let y1 = 1000 + BLEED_EM;
  if (b) {
    x0 = Math.min(x0, Math.floor(b.minX - CONTENT_PAD));
    y0 = Math.min(y0, Math.floor(b.minY - CONTENT_PAD));
    x1 = Math.max(x1, Math.ceil(b.maxX + CONTENT_PAD));
    y1 = Math.max(y1, Math.ceil(b.maxY + CONTENT_PAD));
  }
  [x0, x1] = clampSpan(x0, x1);
  [y0, y1] = clampSpan(y0, y1);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * SVG 書き出し用の範囲: EM スクエアを基本に、送り幅が 1000 を超えるときは横を送り幅まで、線がはみ出すときはそこまで広げる。
 * 余白 (BLEED_EM) は足さない。広げる必要が無ければ EM スクエアのまま (従来と同じ)。
 */
export function contentFrame(advanceWidth: number, strokes: readonly Stroke[]): Frame {
  const W = Math.max(1000, Number.isFinite(advanceWidth) ? advanceWidth : 1000);
  const b = strokesBounds(strokes);
  let x0 = 0;
  let y0 = 0;
  let x1 = W;
  let y1 = 1000;
  if (b && (b.minX < 0 || b.minY < 0 || b.maxX > W || b.maxY > 1000)) {
    x0 = Math.min(x0, Math.floor(b.minX - CONTENT_PAD));
    y0 = Math.min(y0, Math.floor(b.minY - CONTENT_PAD));
    x1 = Math.max(x1, Math.ceil(b.maxX + CONTENT_PAD));
    y1 = Math.max(y1, Math.ceil(b.maxY + CONTENT_PAD));
  }
  [x0, x1] = clampSpan(x0, x1);
  [y0, y1] = clampSpan(y0, y1);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
