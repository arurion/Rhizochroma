/** 紙 (EM スクエア) のパン・ズーム。transform-origin は紙の中心。 */
export interface ViewState {
  zoom: number;
  panX: number;
  panY: number;
}

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 8;
export const INITIAL_VIEW: Readonly<ViewState> = { zoom: 1, panX: 0, panY: 0 };

const clamp = (v: number, lo: number, hi: number): number => (Number.isNaN(v) ? lo : Math.min(Math.max(v, lo), hi));

/** 紙が完全に画面外へ逃げないよう、パンを「拡大後の紙の半径」以内に収める。 */
export function clampView(v: ViewState, paperSize: number): ViewState {
  const zoom = clamp(v.zoom, MIN_ZOOM, MAX_ZOOM);
  const limit = (zoom * Math.max(paperSize, 1)) / 2;
  return { zoom, panX: clamp(v.panX, -limit, limit), panY: clamp(v.panY, -limit, limit) };
}

export function panBy(v: ViewState, dx: number, dy: number, paperSize: number): ViewState {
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
  paperSize: number,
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

export function viewTransformCss(v: ViewState): string {
  return `translate(${v.panX}px, ${v.panY}px) scale(${v.zoom})`;
}
