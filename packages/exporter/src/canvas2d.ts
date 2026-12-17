import type { PathCommand } from '@rhizochroma/core';
import type { Stroke } from '@rhizochroma/format';
import { EM_FRAME, type Frame } from './frame';
import { safeColor, strokeOutline } from './svg';

/** CanvasRenderingContext2D と Path2D の共通部分。DOM に依存せずテストできる。 */
export interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
  closePath(): void;
}

/** PathCommand[] を (EM → 描画座標の倍率 scale をかけて) sink へ流す。 */
export function tracePath(sink: PathSink, cmds: readonly PathCommand[], scale = 1): void {
  for (const c of cmds) {
    switch (c.type) {
      case 'M':
        sink.moveTo(c.x * scale, c.y * scale);
        break;
      case 'L':
        sink.lineTo(c.x * scale, c.y * scale);
        break;
      case 'C':
        sink.bezierCurveTo(c.cp1x * scale, c.cp1y * scale, c.cp2x * scale, c.cp2y * scale, c.x * scale, c.y * scale);
        break;
      case 'Z':
        sink.closePath();
        break;
    }
  }
}

/** 2D コンテキストのうち、本モジュールが使う最小部分。 */
export interface Ctx2DLike extends PathSink {
  clearRect(x: number, y: number, w: number, h: number): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  beginPath(): void;
  fill(): void;
  stroke(): void;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineJoin: string;
}

export interface CanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): Ctx2DLike | null;
}

export interface BufferLimits {
  /** デバイスピクセル比の上限 (既定 3) */
  maxDpr?: number;
  /** バッファの最大面積 [px²] (既定 8,388,608 ≒ 2896²。モバイルのメモリ・上限対策) */
  maxArea?: number;
}

/**
 * CSS 一辺 cssSize のキャンバスに対する正方バッファの一辺 [px] を、DPR と最大面積で安全にクランプして求める。
 * 常に 1 以上の整数。
 */
export function computeBufferSize(cssSize: number, dpr: number, limits: BufferLimits = {}): number {
  const maxDpr = limits.maxDpr ?? 3;
  const maxArea = limits.maxArea ?? 8_388_608;
  const css = Number.isFinite(cssSize) && cssSize > 0 ? cssSize : 1;
  const d = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const side = Math.min(css * Math.min(d, maxDpr), Math.floor(Math.sqrt(maxArea)));
  return Math.max(1, Math.floor(side));
}

/** バッファの一辺の最大 [px] (横長の紙でも、モバイルのキャンバスの上限を超えないように) */
export const MAX_BUFFER_SIDE = 8192;

export interface RenderStyle {
  fill?: string;
  /** ホバー選択ストロークの輪郭ハイライト色 */
  highlight?: string;
  highlightWidth?: number;
}

/**
 * 描画中バッファ (Preview) と確定バッファ (Committed) の 2 層キャンバス (SPEC §4-1)。
 * - 描画中は preview 層だけを毎フレーム再描画し、確定層は触らない (高フレームレート)。
 * - 確定層は、ストローク一覧が変わったとき・ホバーが変わったときだけ再描画する。
 * - 紙の範囲 (frame: EM 座標、y 下向き。既定は EM スクエア 0..1000) をバッファへ拡大して描く。大きなグリフでは、
 *   frame が横に伸び、上下左右に余白を持つ (枠の外 y < 0 や y > 1000 も描ける)。縦の基準 (1000 EM) は変わらない。
 */
export class LayeredCanvas {
  readonly #preview: CanvasLike;
  readonly #committed: CanvasLike;
  #side = 0;
  #scale = 0;
  #frame: Frame = { ...EM_FRAME };

  constructor(preview: CanvasLike, committed: CanvasLike) {
    this.#preview = preview;
    this.#committed = committed;
  }

  /** EM スクエア (1000 EM) 1 辺ぶんのバッファの長さ [px]。frame が広いと、実際のバッファの一辺はこれより大きい。 */
  get bufferSize(): number {
    return this.#side;
  }

  /** バッファの倍率 [px / EM] */
  get scale(): number {
    return this.#scale;
  }

  /**
   * バッファを再設定する (リサイズ・DPR 変化時)。再設定後は再描画が必要。
   * `cssSize` は EM 1000 あたりの CSS px。`frame` を渡すと、その範囲の縦横比のバッファにする。
   * 大きすぎるとき (横長の紙を拡大したときなど) は、一辺 MAX_BUFFER_SIDE・面積 maxArea に収まるよう倍率を落とす。
   * 戻り値は、EM スクエア 1 辺ぶんのバッファの長さ (`bufferSize`)。
   */
  resize(cssSize: number, dpr: number, limits?: BufferLimits, frame: Frame = EM_FRAME): number {
    const side = computeBufferSize(cssSize, dpr, limits);
    let scale = side / 1000;
    this.#frame = { ...frame };
    const isSquare = frame.x === 0 && frame.y === 0 && frame.w === 1000 && frame.h === 1000;
    let bw = side;
    let bh = side;
    if (!isSquare) {
      const maxArea = limits?.maxArea ?? 8_388_608;
      const w0 = frame.w * scale;
      const h0 = frame.h * scale;
      const f = Math.min(1, Math.sqrt(maxArea / Math.max(w0 * h0, 1)), MAX_BUFFER_SIDE / Math.max(w0, 1), MAX_BUFFER_SIDE / Math.max(h0, 1));
      scale *= f;
      bw = Math.max(1, Math.floor(frame.w * scale));
      bh = Math.max(1, Math.floor(frame.h * scale));
    }
    this.#scale = scale;
    this.#side = Math.max(1, Math.floor(scale * 1000));
    for (const c of [this.#preview, this.#committed]) {
      c.width = bw;
      c.height = bh;
    }
    return this.#side;
  }

  /** 確定層: 表示中のストロークを書き順に塗る。hoverId のストロークは輪郭を強調する。 */
  renderCommitted(strokes: readonly Stroke[], hoverId?: number | null, style: RenderStyle = {}): void {
    const ctx = this.#prepare(this.#committed);
    if (!ctx) return;
    const scale = this.#scale;
    for (const s of strokes) {
      if (!s.visible) continue;
      ctx.beginPath();
      tracePath(ctx, strokeOutline(s), scale);
      ctx.fillStyle = style.fill ?? safeColor(s.color);
      ctx.fill();
    }
    if (hoverId !== undefined && hoverId !== null) {
      const hit = strokes.find((s) => s.id === hoverId && s.visible);
      if (hit) {
        ctx.beginPath();
        tracePath(ctx, strokeOutline(hit), scale);
        ctx.strokeStyle = style.highlight ?? '#409cff';
        ctx.lineWidth = (style.highlightWidth ?? 2) * this.#scale * 2;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
    }
  }

  /** 描画中層: 現在のプレビュー輪郭だけを塗る。null で消去。 */
  renderPreview(outline: readonly PathCommand[] | null, style: RenderStyle = {}): void {
    const ctx = this.#prepare(this.#preview);
    if (!ctx || !outline) return;
    ctx.beginPath();
    tracePath(ctx, outline, this.#scale);
    ctx.fillStyle = style.fill ?? '#000000';
    ctx.fill();
  }

  clearAll(): void {
    this.#prepare(this.#preview);
    this.#prepare(this.#committed);
  }

  #prepare(canvas: CanvasLike): Ctx2DLike | null {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // frame の左上 (EM) がバッファの左上になるよう、平行移動する (既定の EM スクエアでは単位行列のまま)
    if (this.#frame.x !== 0 || this.#frame.y !== 0) ctx.setTransform(1, 0, 0, 1, -this.#frame.x * this.#scale, -this.#frame.y * this.#scale);
    return ctx;
  }
}
