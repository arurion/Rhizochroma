/** 紙 (EM スクエア) のパン・ズーム。transform-origin は紙の中心。 */
export interface ViewState {
  zoom: number;
  panX: number;
  panY: number;
}

/** 横長の大きなグリフ (送り幅 8000 など) の紙全体を画面に収められるよう、小さく取る */
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 8;
export const INITIAL_VIEW: Readonly<ViewState> = { zoom: 1, panX: 0, panY: 0 };

const clamp = (v: number, lo: number, hi: number): number => (Number.isNaN(v) ? lo : Math.min(Math.max(v, lo), hi));

/** 紙の大きさ [CSS px、拡大前]。正方形なら数値ひとつでもよい。 */
export type PaperSize = number | { w: number; h: number };
const paperW = (p: PaperSize): number => (typeof p === 'number' ? p : p.w);
const paperH = (p: PaperSize): number => (typeof p === 'number' ? p : p.h);

/** 紙が完全に画面外へ逃げないよう、パンを「拡大後の紙の半径」(縦横それぞれ) 以内に収める。 */
export function clampView(v: ViewState, paperSize: PaperSize): ViewState {
  const zoom = clamp(v.zoom, MIN_ZOOM, MAX_ZOOM);
  const lx = (zoom * Math.max(paperW(paperSize), 1)) / 2;
  const ly = (zoom * Math.max(paperH(paperSize), 1)) / 2;
  return { zoom, panX: clamp(v.panX, -lx, lx), panY: clamp(v.panY, -ly, ly) };
}

/**
 * 紙全体が画面 (ステージ) に収まる倍率。1 を超えない (小さい紙を拡大しない)。ステージの大きさが不明 (0) なら 1。
 * `margin` は、ステージの周りに空ける余白の合計 [px] (紙の初期サイズ = min(ステージ) - 24 と同じ)。
 */
export function fitZoomFor(stageW: number, stageH: number, paperW_: number, paperH_: number, margin = 24): number {
  if (!(stageW > 0) || !(stageH > 0) || !(paperW_ > 0) || !(paperH_ > 0)) return 1;
  const z = Math.min(1, Math.max(stageW - margin, 1) / paperW_, Math.max(stageH - margin, 1) / paperH_);
  return clamp(z, MIN_ZOOM, 1);
}

export function panBy(v: ViewState, dx: number, dy: number, paperSize: PaperSize): ViewState {
  return clampView({ ...v, panX: v.panX + dx, panY: v.panY + dy }, paperSize);
}

/**
 * 画面上の点 q (ステージ座標) を固定したまま倍率を factor 倍する。c は紙の中心 (ステージ座標)。
 * screen(p) = c + pan + zoom · (p − c) を保つ。
 */
export function zoomAt(
  v: ViewState,
  factor: number,
  q: { x: number; y: number },
  c: { x: number; y: number },
  paperSize: PaperSize,
): ViewState {
  if (!Number.isFinite(factor) || factor <= 0) return v;
  const next = clamp(v.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  const ratio = next / v.zoom;
  return clampView(
    {
      zoom: next,
      panX: q.x - c.x - ratio * (q.x - c.x - v.panX),
      panY: q.y - c.y - ratio * (q.y - c.y - v.panY),
    },
    paperSize,
  );
}

/** 紙の範囲 (EM)。exporter の `Frame` と同じ形 (view.ts は exporter に依存しない) */
export interface FrameRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 紙の範囲 (frame) が `prev` から `next` に変わっても、画面上の同じ位置に同じ EM 座標が映り続けるよう、パンを補正する。
 *
 * 紙は常にステージの中心に置かれ (CSS の `place-content: center`)、紙の中心 (frame の中心) を基準に拡大縮小する。
 * 画面上の EM 座標 p の位置は `ステージ中心 + pan + k · (p − frame の中心)` (k = zoom · size / 1000)。
 * frame の中心が (next − prev) だけ動くと、同じ p を同じ位置に保つには pan を `k · (next の中心 − prev の中心)` だけずらせばよい。
 * 倍率は変えない (送り幅を広げただけで、見ていた場所が急に小さくなって見失わないように)。クランプはしない (呼び出し側で行う)。
 *
 * @param size 紙の縦の大きさ [CSS px] (EM 1000 に相当。frame の大きさに依らない)
 */
export function keepFramePosition(v: ViewState, size: number, prev: FrameRect, next: FrameRect): ViewState {
  const k = (v.zoom * size) / 1000;
  const dx = next.x + next.w / 2 - (prev.x + prev.w / 2);
  const dy = next.y + next.h / 2 - (prev.y + prev.h / 2);
  return { ...v, panX: v.panX + k * dx, panY: v.panY + k * dy };
}

/** 形を整える中の拡大プレビュー窓: 窓の中身の一辺 [CSS px] の既定 (CSS の `--loupe` と同じ値。狭い画面では実寸がこれより小さくなる) */
export const LOUPE_PX = 160;
/** 拡大率の範囲。等倍 (1) に近づくほど「指の裏が見える鏡」になる */
export const LOUPE_MAGNIFY_MAX = 1.5;
export const LOUPE_MAGNIFY_MIN = 1.05;
/** 拡大率 = clamp(LOUPE_MAGNIFY_FIT / zoom, MIN, MAX)。画面の拡大率 (zoom) に反比例して落とす。 */
export const LOUPE_MAGNIFY_FIT = 2.4;

/**
 * 拡大プレビュー窓の、画面に見えている大きさに対する倍率。キャンバスの zoom が 1 以下なら 1.5 倍、
 * zoom が大きいほど下げ、zoom 約 2.3 以上では 1.05 倍 (ほぼ等倍で、指の下を覗く鏡) にする。
 * 倍率を固定すると、ズームしたぶんさらに拡大されて、窓に映る範囲 (EM) が zoom に反比例して狭くなり、頂点の近くしか見えなくなる。
 * 不正な zoom (0 以下・非有限) は 1 として扱う。
 */
export function loupeMagnify(zoom: number): number {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return Math.max(LOUPE_MAGNIFY_MIN, Math.min(LOUPE_MAGNIFY_MAX, LOUPE_MAGNIFY_FIT / z));
}

/**
 * 拡大プレビュー窓の一辺 (`facePx` [px]) に映る範囲の一辺 [EM]。
 * `size` は紙の大きさ [CSS px] (EM 1000 に相当)、`zoom` は表示の倍率。
 */
export function loupeSpanEm(facePx: number, size: number, zoom: number): number {
  const pxPerEm = (size * (Number.isFinite(zoom) && zoom > 0 ? zoom : 1)) / 1000;
  return facePx / (loupeMagnify(zoom) * pxPerEm);
}

export function viewTransformCss(v: ViewState): string {
  return `translate(${v.panX}px, ${v.panY}px) scale(${v.zoom})`;
}
