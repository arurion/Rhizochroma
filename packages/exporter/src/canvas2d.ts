import type { PathCommand } from '@rhizochroma/core';
import type { Stroke } from '@rhizochroma/format';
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
 * - EM スクエア (0..1000, y 下向き) をそのままバッファへ拡大して描く。
 */
export class LayeredCanvas {
  readonly #preview: CanvasLike;
  readonly #committed: CanvasLike;
  #side = 0;

  constructor(preview: CanvasLike, committed: CanvasLike) {
    this.#preview = preview;
    this.#committed = committed;
  }

  get bufferSize(): number {
    return this.#side;
  }

  /** バッファを再設定する (リサイズ・DPR 変化時)。再設定後は再描画が必要。 */
  resize(cssSize: number, dpr: number, limits?: BufferLimits): number {
    this.#side = computeBufferSize(cssSize, dpr, limits);
    for (const c of [this.#preview, this.#committed]) {
      c.width = this.#side;
      c.height = this.#side;
    }
    return this.#side;
  }

  /** 確定層: 表示中のストロークを書き順に塗る。hoverId のストロークは輪郭を強調する。 */
  renderCommitted(strokes: readonly Stroke[], hoverId?: number | null, style: RenderStyle = {}): void {
    const ctx = this.#prepare(this.#committed);
    if (!ctx) return;
    const scale = this.#side / 1000;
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
        ctx.lineWidth = (style.highlightWidth ?? 2) * (this.#side / 1000) * 2;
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
    tracePath(ctx, outline, this.#side / 1000);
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
    return ctx;
  }
}
