import { bendRaw, buildStrokeOutline, distanceToPolyline, pickHandleIndices, translateRaw, type RawPoint, type StrokeOptions } from '@rhizochroma/core';
import { LayeredCanvas, metricsOf, pathToSvgD, strokeOutline } from '@rhizochroma/exporter';
import { frameAt, planAnimation, prefixByFraction, type AnimPlan } from './anim';
import type { StudioController } from './controller';
import { clear, h } from './dom';
import { TouchNavigator, type NavAction } from './gestures';
import { guideShapes, xrayGeometry } from './guides';
import { icon } from './icons';
import { INITIAL_VIEW, panBy, viewTransformCss, zoomAt, type ViewState } from './view';

const SVG_NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag: string, attrs: Record<string, string | number>): SVGElement => {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
};

interface Drawing {
  id: number;
  pointerType: string;
  raw: RawPoint[];
  options: StrokeOptions;
}

/** 形を整えるモードのドラッグ: 点をつかんで曲げる ('bend') / 線をつかんで動かす ('move') */
interface EditDrag {
  id: number;
  pointerId: number;
  kind: 'bend' | 'move';
  /** 曲げる点の生入力点の添字 */
  index: number;
  start: { x: number; y: number };
  dx: number;
  dy: number;
  /** ドラッグ中のプレビュー用の生入力点 (編集後) */
  raw: RawPoint[];
}

/**
 * 作業キャンバス。紙 (EM スクエア) は白い静かな面で、光沢・ぼかし・透かしを載せない (SPEC §5.1-1)。
 * 層: ガイド (SVG) < 確定 (canvas) < 描画中 (canvas) < X-Ray (SVG)。パン・ズームは紙全体の CSS transform。
 */
export class CanvasView {
  readonly el: HTMLElement;
  onPlayingChange: (playing: boolean) => void = () => undefined;

  readonly #ctrl: StudioController;
  readonly #paper: HTMLElement;
  readonly #guides: SVGElement;
  readonly #xray: SVGElement;
  readonly #edit: SVGElement;
  readonly #fit: HTMLButtonElement;
  readonly #layered: LayeredCanvas;
  readonly #nav: TouchNavigator;
  #size = 320;
  #view: ViewState = { ...INITIAL_VIEW };
  #drawing: Drawing | null = null;
  #editDrag: EditDrag | null = null;
  #raf = 0;
  #renderQueued = false;
  #previewQueued = false;
  #anim: { plan: AnimPlan; start: number; raf: number } | null = null;
  #rebufferTimer: ReturnType<typeof setTimeout> | null = null;
  #observer: ResizeObserver | null = null;
  readonly #onWindowWheel = (e: WheelEvent) => {
    if (e.ctrlKey) e.preventDefault(); // トラックパッドのピンチでブラウザ全体が拡大されるのを防ぐ
  };

  constructor(ctrl: StudioController) {
    this.#ctrl = ctrl;
    const committed = h('canvas', { class: 'layer', 'aria-hidden': 'true' });
    const preview = h('canvas', { class: 'layer', 'aria-hidden': 'true' });
    this.#guides = svgEl('svg', { viewBox: '0 0 1000 1000', class: 'overlay guides', 'aria-hidden': 'true' });
    this.#xray = svgEl('svg', { viewBox: '0 0 1000 1000', class: 'overlay xray', 'aria-hidden': 'true' });
    this.#edit = svgEl('svg', { viewBox: '0 0 1000 1000', class: 'overlay edit', 'aria-hidden': 'true' });
    this.#paper = h('div', { class: 'paper' }, this.#guides as unknown as Node, committed, preview, this.#xray as unknown as Node, this.#edit as unknown as Node);
    this.#fit = h('button', { class: 'icon-btn fit-btn glass', type: 'button', 'aria-label': '表示位置を戻す', title: '表示位置を戻す', hidden: true }, icon('fit'));
    this.#fit.addEventListener('click', () => this.resetView());
    this.el = h('div', { class: 'stage', role: 'application', 'aria-label': '作業キャンバス' }, this.#paper, this.#fit);
    this.#layered = new LayeredCanvas(preview, committed);
    this.#nav = new TouchNavigator({ singlePan: () => this.#ctrl.prefs.stylusOnly });

    const s = this.el;
    s.addEventListener('pointerdown', this.#onDown);
    s.addEventListener('pointermove', this.#onMove);
    s.addEventListener('pointerup', this.#onUp);
    s.addEventListener('pointercancel', this.#onCancel);
    s.addEventListener('wheel', this.#onWheel, { passive: false });
    s.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('wheel', this.#onWindowWheel, { passive: false });
  }

  get paperSize(): number {
    return this.#size;
  }
  get playing(): boolean {
    return this.#anim !== null;
  }

  /** DOM に載った後に呼ぶ。ステージの大きさを監視してレイアウトする。 */
  mount(): void {
    if (typeof ResizeObserver !== 'undefined') {
      this.#observer = new ResizeObserver(() => this.layout());
      this.#observer.observe(this.el);
    } else {
      window.addEventListener('resize', () => this.layout());
    }
    this.layout();
  }

  destroy(): void {
    this.#observer?.disconnect();
    this.stopAnimation();
    window.removeEventListener('wheel', this.#onWindowWheel);
    if (this.#rebufferTimer) clearTimeout(this.#rebufferTimer);
  }

  layout(): void {
    const w = this.el.clientWidth;
    const h2 = this.el.clientHeight;
    if (w > 0 && h2 > 0) this.#size = Math.max(120, Math.floor(Math.min(w, h2) - 24));
    this.#paper.style.width = `${this.#size}px`;
    this.#paper.style.height = `${this.#size}px`;
    this.#applyView(false);
    this.#rebuffer();
    this.requestRender();
  }

  resetView(): void {
    this.#view = { ...INITIAL_VIEW };
    this.#applyView(true);
  }

  /** コントローラの通知を受けて再描画する。 */
  onController(reason: string): void {
    if (reason === 'glyph' || reason === 'project' || reason === 'hover' || reason === 'prefs' || reason === 'pathedit' || reason === 'selection' || reason.startsWith('store:')) {
      if (reason === 'glyph' || reason === 'project') this.stopAnimation();
      if (this.#editDrag && this.#ctrl.pathEditTargetId !== this.#editDrag.id) this.#cancelEditDrag();
      this.requestRender();
    }
  }

  requestRender(): void {
    if (this.#renderQueued) return;
    this.#renderQueued = true;
    this.#raf = this.#schedule(() => {
      this.#renderQueued = false;
      this.#renderNow();
    });
  }

  // ---- 描画 ----
  #schedule(fn: () => void): number {
    return typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : (setTimeout(fn, 16) as unknown as number);
  }

  #renderNow(): void {
    this.#renderGuides();
    if (this.#anim) return;
    const drag = this.#editDrag;
    const strokes = drag ? this.#ctrl.currentStrokes.filter((s) => s.id !== drag.id) : this.#ctrl.currentStrokes;
    this.#layered.renderCommitted(strokes, this.#ctrl.hoverStrokeId);
    const dragged = drag ? this.#ctrl.currentStrokes.find((s) => s.id === drag.id) : undefined;
    if (drag && dragged) this.#layered.renderPreview(buildStrokeOutline(drag.raw, dragged.options, { final: true }), { fill: dragged.color });
    this.#renderXray();
    this.#renderEdit();
  }

  /** 形を整えるモード: 対象の中心線 (点線) と、頂点移動のつまみ (代表点) を重ねる。ドラッグ中は編集後の位置。 */
  #renderEdit(): void {
    clear(this.#edit);
    const id = this.#ctrl.pathEditTargetId;
    if (id === null || this.#anim) return;
    const s = this.#ctrl.currentStrokes.find((x) => x.id === id);
    if (!s || s.rawPoints.length < 2) return;
    const raw = this.#editDrag?.raw ?? s.rawPoints;
    const u = 1000 / (this.#size * this.#view.zoom);
    this.#edit.append(svgEl('path', { class: 'edit-line', d: raw.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' '), 'vector-effect': 'non-scaling-stroke' }));
    for (const i of pickHandleIndices(s.rawPoints)) {
      const p = raw[i]!;
      this.#edit.append(svgEl('circle', { class: `edit-node${this.#editDrag?.kind === 'bend' && this.#editDrag.index === i ? ' is-active' : ''}`, cx: p.x, cy: p.y, r: 6 * u }));
    }
  }

  /** 形を整えるモードでのポインタ押下。点をつかめば曲げ、線をつかめば移動。それ以外は何もしない。 */
  #beginEdit(e: PointerEvent, id: number): void {
    const s = this.#ctrl.currentStrokes.find((x) => x.id === id);
    if (!s || s.rawPoints.length < 2) return;
    const pos = this.#toEm(e);
    const u = 1000 / (this.#size * this.#view.zoom);
    let index = -1;
    let best = 18 * u; // つまみをつかめる半径 (画面上で一定)
    for (const i of pickHandleIndices(s.rawPoints)) {
      const d = Math.hypot(s.rawPoints[i]!.x - pos.x, s.rawPoints[i]!.y - pos.y);
      if (d < best) {
        best = d;
        index = i;
      }
    }
    let kind: 'bend' | 'move' = 'bend';
    if (index < 0) {
      const halfWidthEm = (s.options.baseWidth * (1000 / s.options.canvasPx)) / 2;
      if (distanceToPolyline(s.rawPoints, pos) > Math.max(16 * u, halfWidthEm + 8 * u)) return;
      kind = 'move';
    }
    e.preventDefault();
    this.#editDrag = { id, pointerId: e.pointerId, kind, index, start: { x: pos.x, y: pos.y }, dx: 0, dy: 0, raw: s.rawPoints };
    this.requestRender();
  }

  #updateEditDrag(e: PointerEvent): void {
    const d = this.#editDrag;
    if (!d) return;
    const s = this.#ctrl.currentStrokes.find((x) => x.id === d.id);
    if (!s) return;
    const pos = this.#toEm(e);
    d.dx = pos.x - d.start.x;
    d.dy = pos.y - d.start.y;
    d.raw = (d.kind === 'bend' ? bendRaw(s.rawPoints, s.options, d.index, d.dx, d.dy) : translateRaw(s.rawPoints, d.dx, d.dy)) ?? s.rawPoints;
    this.requestRender();
  }

  #cancelEditDrag(): void {
    if (!this.#editDrag) return;
    this.#editDrag = null;
    this.#layered.renderPreview(null);
    this.requestRender();
  }

  #renderGuides(): void {
    clear(this.#guides);
    const p = this.#ctrl.prefs;
    const m = metricsOf(this.#ctrl.project);
    const shapes = guideShapes(
      { em: p.guideEm, face: p.guideFace, baseline: p.guideBaseline, center: p.guideCenter },
      { ascender: m.ascender, unitsPerEm: m.unitsPerEm },
    );
    for (const g of shapes) {
      const common = { class: `guide guide-${g.id}`, 'vector-effect': 'non-scaling-stroke' };
      this.#guides.append(
        g.shape === 'rect'
          ? svgEl('rect', { ...common, x: g.x, y: g.y, width: g.w, height: g.h })
          : svgEl('line', { ...common, x1: g.x1, y1: g.y1, x2: g.x2, y2: g.y2 }),
      );
    }
  }

  #renderXray(): void {
    clear(this.#xray);
    if (!this.#ctrl.prefs.xray) return;
    const u = 1000 / (this.#size * this.#view.zoom); // 1 画面 px あたりの EM 長 (点の大きさを画面上で一定に保つ)
    for (const s of this.#ctrl.currentStrokes) {
      if (!s.visible) continue;
      const outline = strokeOutline(s);
      this.#xray.append(svgEl('path', { class: 'xray-outline', d: pathToSvgD(outline), 'vector-effect': 'non-scaling-stroke' }));
      const g = xrayGeometry(outline);
      for (const hd of g.handles) {
        this.#xray.append(svgEl('line', { class: 'xray-handle-line', x1: hd.anchor.x, y1: hd.anchor.y, x2: hd.control.x, y2: hd.control.y, 'vector-effect': 'non-scaling-stroke' }));
        this.#xray.append(svgEl('circle', { class: 'xray-handle', cx: hd.control.x, cy: hd.control.y, r: 2.5 * u }));
      }
      for (const a of g.anchors) {
        this.#xray.append(svgEl('rect', { class: 'xray-anchor', x: a.x - 3 * u, y: a.y - 3 * u, width: 6 * u, height: 6 * u }));
      }
    }
  }

  #rebuffer(): void {
    const dpr = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
    this.#layered.resize(this.#size, dpr * this.#view.zoom, { maxDpr: 6 });
  }

  #applyView(rebufferSoon: boolean): void {
    this.#paper.style.transform = viewTransformCss(this.#view);
    const changed = this.#view.zoom !== 1 || this.#view.panX !== 0 || this.#view.panY !== 0;
    this.#fit.hidden = !changed;
    if (this.#ctrl.prefs.xray) this.requestRender();
    if (rebufferSoon) {
      if (this.#rebufferTimer) clearTimeout(this.#rebufferTimer);
      // 拡大率が確定してから、その解像度でバッファを作り直す (ジェスチャ中は CSS 拡大のまま)
      this.#rebufferTimer = setTimeout(() => {
        this.#rebuffer();
        this.requestRender();
      }, 180);
    }
  }

  // ---- ポインタ入力 ----
  #toEm(e: { clientX: number; clientY: number }): { x: number; y: number; inside: boolean } {
    const r = this.#paper.getBoundingClientRect();
    const x = ((e.clientX - r.left) / (r.width || 1)) * 1000;
    const y = ((e.clientY - r.top) / (r.height || 1)) * 1000;
    return { x, y, inside: x >= 0 && x <= 1000 && y >= 0 && y <= 1000 };
  }

  #rawPoint(e: PointerEvent): RawPoint {
    const { x, y } = this.#toEm(e);
    const p: RawPoint = { x, y, t: e.timeStamp };
    if (e.pointerType === 'pen' && e.pressure > 0) p.p = e.pressure;
    else if (e.pointerType !== 'pen' && e.pressure > 0 && e.pressure !== 0.5 && e.pressure !== 1) p.p = e.pressure;
    return p;
  }

  readonly #onDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.#anim) this.stopAnimation();
    // ペンで描いている最中は、他のポインタ (手のひら) を無視する
    if (this.#drawing && this.#drawing.pointerType === 'pen' && e.pointerId !== this.#drawing.id) return;
    const touch = e.pointerType === 'touch';
    try {
      this.el.setPointerCapture?.(e.pointerId);
    } catch {
      /* 合成イベント等では失敗しうる */
    }
    if (touch) {
      this.#nav.down(e.pointerId, e.clientX, e.clientY, e.timeStamp);
      if (this.#nav.pointerCount >= 2) {
        this.#cancelDrawing();
        return;
      }
    }
    // スタイラス優先 (Palm Rejection): ペンだけが描く。指・マウスは描かない
    if (this.#ctrl.prefs.stylusOnly && e.pointerType !== 'pen') return;
    if (this.#drawing) {
      if (this.#drawing.id === e.pointerId) return;
      this.#cancelDrawing();
    }
    const editId = this.#ctrl.pathEditTargetId;
    if (editId !== null) {
      // 形を整えるモード中は、描かずに編集のつかみ判定だけを行う
      if (!this.#editDrag) this.#beginEdit(e, editId);
      return;
    }
    const first = this.#rawPoint(e);
    if (!this.#toEm(e).inside) return;
    e.preventDefault();
    this.#drawing = { id: e.pointerId, pointerType: e.pointerType, raw: [first], options: this.#ctrl.penOptions(this.#size) };
    this.#queuePreview();
  };

  readonly #onMove = (e: PointerEvent): void => {
    if (this.#editDrag && e.pointerId === this.#editDrag.pointerId) this.#updateEditDrag(e);
    const d = this.#drawing;
    if (d && e.pointerId === d.id) {
      const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      for (const ev of events.length > 0 ? events : [e]) d.raw.push(this.#rawPoint(ev));
      this.#queuePreview();
    }
    if (e.pointerType === 'touch') this.#apply(this.#nav.move(e.pointerId, e.clientX, e.clientY));
  };

  readonly #onUp = (e: PointerEvent): void => {
    const ed = this.#editDrag;
    if (ed && e.pointerId === ed.pointerId) {
      this.#updateEditDrag(e);
      this.#editDrag = null;
      this.#layered.renderPreview(null);
      // 動きが小さすぎるもの (ただのタップ) は何も変えない。1 回のドラッグ = 1 回の Undo
      if (Math.hypot(ed.dx, ed.dy) >= 0.5) {
        if (ed.kind === 'bend') this.#ctrl.bendStroke(ed.id, ed.index, ed.dx, ed.dy);
        else this.#ctrl.translateStroke(ed.id, ed.dx, ed.dy);
      } else this.requestRender();
    }
    const d = this.#drawing;
    if (d && e.pointerId === d.id) {
      d.raw.push(this.#rawPoint(e));
      this.#drawing = null;
      this.#layered.renderPreview(null);
      this.#ctrl.commitStroke(d.raw, this.#size);
    }
    if (e.pointerType === 'touch') this.#apply(this.#nav.up(e.pointerId, e.timeStamp));
    try {
      this.el.releasePointerCapture?.(e.pointerId);
    } catch {
      /* noop */
    }
  };

  readonly #onCancel = (e: PointerEvent): void => {
    if (this.#drawing && e.pointerId === this.#drawing.id) this.#cancelDrawing();
    if (this.#editDrag && e.pointerId === this.#editDrag.pointerId) this.#cancelEditDrag();
    if (e.pointerType === 'touch') this.#nav.cancel(e.pointerId);
  };

  readonly #onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const r = this.el.getBoundingClientRect();
    if (e.ctrlKey) {
      const q = { x: e.clientX - r.left, y: e.clientY - r.top };
      this.#view = zoomAt(this.#view, Math.exp(-e.deltaY * 0.0125), q, { x: r.width / 2, y: r.height / 2 }, this.#size);
    } else {
      this.#view = panBy(this.#view, -e.deltaX, -e.deltaY, this.#size);
    }
    this.#applyView(true);
  };

  #cancelDrawing(): void {
    if (!this.#drawing) return;
    this.#drawing = null;
    this.#layered.renderPreview(null);
  }

  #apply(actions: readonly NavAction[]): void {
    if (actions.length === 0) return;
    const r = this.el.getBoundingClientRect();
    for (const a of actions) {
      if (a.kind === 'pan') this.#view = panBy(this.#view, a.dx, a.dy, this.#size);
      else if (a.kind === 'zoom') {
        this.#view = zoomAt(this.#view, a.factor, { x: a.cx - r.left, y: a.cy - r.top }, { x: r.width / 2, y: r.height / 2 }, this.#size);
      } else this.#ctrl.undo();
    }
    this.#applyView(true);
  }

  #queuePreview(): void {
    if (this.#previewQueued) return;
    this.#previewQueued = true;
    this.#schedule(() => {
      this.#previewQueued = false;
      const d = this.#drawing;
      if (d) this.#layered.renderPreview(buildStrokeOutline(d.raw, d.options, { final: false }));
    });
  }

  // ---- 書き順アニメーション ----
  toggleAnimation(): void {
    if (this.#anim) this.stopAnimation();
    else this.startAnimation();
  }

  startAnimation(): boolean {
    const plan = planAnimation(this.#ctrl.currentStrokes);
    if (plan.total === 0) return false;
    this.#cancelDrawing();
    this.#cancelEditDrag();
    this.#xray.replaceChildren();
    const anim = { plan, start: performance.now(), raf: 0 };
    this.#anim = anim;
    const tick = (now: number): void => {
      if (this.#anim !== anim) return;
      const frame = frameAt(plan, now - anim.start);
      const strokes = this.#ctrl.currentStrokes;
      const done = new Set(frame.doneIds);
      this.#layered.renderCommitted(strokes.filter((s) => done.has(s.id)), null);
      const part = frame.partial && strokes.find((s) => s.id === frame.partial!.strokeId);
      if (part && frame.partial) {
        const raw = prefixByFraction(part.rawPoints, frame.partial.fraction);
        this.#layered.renderPreview(buildStrokeOutline(raw, part.options, { final: false }), { fill: part.color });
      } else this.#layered.renderPreview(null);
      if (frame.finished) {
        this.stopAnimation();
        return;
      }
      anim.raf = this.#schedule(() => tick(performance.now()));
    };
    this.onPlayingChange(true);
    anim.raf = this.#schedule(() => tick(performance.now()));
    return true;
  }

  stopAnimation(): void {
    if (!this.#anim) return;
    this.#anim = null;
    this.#layered.renderPreview(null);
    this.onPlayingChange(false);
    this.requestRender();
  }
}
