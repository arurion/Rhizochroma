import { bendRaw, buildStrokeOutline, distanceToPolyline, pickHandleIndices, translateRaw, type PathCommand, type RawPoint, type StrokeOptions } from '@rhizochroma/core';
import { EM_FRAME, LayeredCanvas, metricsOf, paperFrame, pathToSvgD, strokeOutline, type Frame } from '@rhizochroma/exporter';
import type { Stroke } from '@rhizochroma/format';
import { frameAt, planAnimation, prefixByFraction, type AnimPlan } from './anim';
import type { StudioController } from './controller';
import { clear, h } from './dom';
import { TouchNavigator, type NavAction } from './gestures';
import { guideShapes, xrayGeometry } from './guides';
import { icon } from './icons';
import { INITIAL_VIEW, LOUPE_PX, clampView, fitZoomFor, keepFramePosition, loupeMagnify, loupeSpanEm, panBy, viewTransformCss, zoomAt, type PaperSize, type ViewState } from './view';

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

/** つまみ (代表点) をつかめる半径 [画面上の px]。タッチで掴みやすいよう広め */
const NODE_HIT_PX = 24;

/** ポインタが押した位置から画面上でこれだけ動いたら、ドラッグとみなして窓を出す [px]。つまみのただのタップ (選択) で、窓が一瞬ちらつかないように */
const LOUPE_START_PX = 4;
/** 窓を反対の隅へ移すときの余白 (ステージ幅に対する割合)。中央付近で指が行き来しても、窓が左右にちらつかないように */
const LOUPE_SIDE_HYSTERESIS = 0.08;

/** 形を整えるモードのドラッグ: 点を曲げる ('bend') / 線全体を動かす ('move')。つまみ・線をつかむ場合と、余白からの相対ドラッグ (relative) がある */
interface EditDrag {
  id: number;
  pointerId: number;
  kind: 'bend' | 'move';
  /** 曲げる点の生入力点の添字 */
  index: number;
  /** 押した位置にあったつまみの添字 (無ければ -1)。ただのタップで選択に使う */
  node: number;
  /** 余白から始めた相対ドラッグ (指が文字を隠さない)。押した位置ではなく、動かした量だけを使う */
  relative: boolean;
  start: { x: number; y: number };
  dx: number;
  dy: number;
  /** ドラッグ中のプレビュー用の生入力点 (編集後) */
  raw: RawPoint[];
  /** 拡大プレビュー窓を出している隅 (null = まだ決めていない)。操作点が中央をまたぐまで動かさない */
  loupeSide: 'left' | 'right' | null;
  /** ポインタが LOUPE_START_PX 以上動いて、窓を出す状態になったか (一度出たら、ドラッグが終わるまで保つ) */
  loupeOn: boolean;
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
  /** 形を整える中の拡大プレビュー窓 (ステージの上隅に固定。ドラッグ中だけ表示) */
  readonly #loupe: HTMLElement;
  readonly #loupeSvg: SVGElement;
  /** 輪郭 → SVG の d 属性 (ドラッグ中、動かさない他の画を毎フレーム文字列にしなおさない) */
  readonly #outlineD = new WeakMap<readonly PathCommand[], string>();
  readonly #fit: HTMLButtonElement;
  readonly #layered: LayeredCanvas;
  readonly #nav: TouchNavigator;
  #size = 320;
  #view: ViewState = { ...INITIAL_VIEW };
  /** 紙の範囲 (EM)。通常は EM スクエア。大きなグリフでは横に伸び、上下左右に余白が付く (paperFrame) */
  #frame: Frame = { ...EM_FRAME };
  #drawing: Drawing | null = null;
  #editDrag: EditDrag | null = null;
  /** 形を整えるモードで選択している頂点 (つまみをタップ/ドラッグすると選ぶ)。余白のドラッグはこの頂点 (無ければ線全体) を動かす */
  #selNode: { id: number; index: number } | null = null;
  /** つまみの位置 (生入力点の添字) はストロークごとに固定する。編集で弧長が変わっても、つまみが入れ替わらないように */
  #handleCache: { id: number; len: number; idx: number[] } | null = null;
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
    this.#loupeSvg = svgEl('svg', { class: 'loupe-face', viewBox: '0 0 100 100', 'aria-hidden': 'true' });
    this.#loupe = h('div', { class: 'edit-loupe glass is-right', hidden: true, 'aria-hidden': 'true' }, this.#loupeSvg as unknown as Node);
    this.el = h('div', { class: 'stage', role: 'application', 'aria-label': '作業キャンバス' }, this.#paper, this.#fit, this.#loupe);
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
    const atFit = this.#isFit();
    if (w > 0 && h2 > 0) this.#size = Math.max(120, Math.floor(Math.min(w, h2) - 24));
    this.#frame = this.#computeFrame();
    this.#applyFrameAttrs();
    this.#view = atFit ? this.#fitView() : clampView(this.#view, this.#paperPx());
    this.#applyView(false);
    this.#rebuffer();
    this.requestRender();
  }

  /** 紙全体が画面に収まる位置・倍率に戻す (fit)。大きなグリフでは、広がった横長の紙全体が収まるよう縮小する。 */
  resetView(): void {
    this.#view = this.#fitView();
    this.#applyView(true);
  }

  // ---- 紙の範囲 (frame): 通常は EM スクエア。大きなグリフでは横に伸び、上下左右に余白 ----
  #computeFrame(): Frame {
    return paperFrame(this.#ctrl.advanceWidth, this.#ctrl.currentStrokes, this.#ctrl.prefs.bleed);
  }
  /** 紙の大きさ [CSS px、ズーム前]。縦は常に EM 1000 = size (線の太さの基準を変えない) */
  #paperPx(): { w: number; h: number } {
    return { w: (this.#size * this.#frame.w) / 1000, h: (this.#size * this.#frame.h) / 1000 };
  }
  #fitView(): ViewState {
    const p = this.#paperPx();
    return { zoom: fitZoomFor(this.el.clientWidth, this.el.clientHeight, p.w, p.h), panX: 0, panY: 0 };
  }
  #isFit(): boolean {
    const f = this.#fitView();
    return Math.abs(this.#view.zoom - f.zoom) < 1e-6 && this.#view.panX === 0 && this.#view.panY === 0;
  }
  #applyFrameAttrs(): void {
    const f = this.#frame;
    const p = this.#paperPx();
    this.#paper.style.width = `${p.w}px`;
    this.#paper.style.height = `${p.h}px`;
    const vb = `${f.x} ${f.y} ${f.w} ${f.h}`;
    for (const svg of [this.#guides, this.#xray, this.#edit]) svg.setAttribute('viewBox', vb);
  }
  /**
   * 紙の範囲が変わったら (送り幅・はみ出した線・「枠の外にも描く」・文字の切り替え) 反映する。変わったら true。
   * `forceFit` (文字・プロジェクトの切り替え) のときだけ、新しい紙全体が収まるよう fit し直す。
   * それ以外 (送り幅・余白・はみ出した線の変更) は、**倍率を変えず、画面に映っていた場所が同じ位置に留まる**よう
   * パンを補正する。勝手に縮小して見ていた場所を見失わないように。全体を見たいときは「表示位置を戻す」(fit ボタン)。
   */
  #syncFrame(forceFit: boolean): boolean {
    const next = this.#computeFrame();
    const prev = this.#frame;
    if (next.x === prev.x && next.y === prev.y && next.w === prev.w && next.h === prev.h) return false;
    this.#frame = next;
    this.#applyFrameAttrs();
    this.#view = forceFit ? this.#fitView() : clampView(keepFramePosition(this.#view, this.#size, prev, next), this.#paperPx());
    this.#applyView(false);
    this.#rebuffer();
    return true;
  }

  /** コントローラの通知を受けて再描画する。 */
  onController(reason: string): void {
    if (reason === 'glyph' || reason === 'project' || reason === 'hover' || reason === 'prefs' || reason === 'pathedit' || reason === 'selection' || reason.startsWith('store:')) {
      this.#syncFrame(reason === 'glyph' || reason === 'project');
      if (reason === 'glyph' || reason === 'project') this.stopAnimation();
      if (this.#editDrag && this.#ctrl.pathEditTargetId !== this.#editDrag.id) this.#cancelEditDrag();
      if (this.#ctrl.pathEditTargetId === null) this.#selNode = null;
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
    let edited: PathCommand[] | null = null;
    if (drag && dragged) {
      edited = buildStrokeOutline(drag.raw, dragged.options, { final: true });
      this.#layered.renderPreview(edited, { fill: dragged.color });
    }
    this.#renderXray();
    this.#renderEdit();
    this.#renderLoupe(drag, dragged, edited);
  }

  #hideLoupe(): void {
    if (!this.#loupe.hidden) this.#loupe.hidden = true;
  }

  #outlineToD(s: Stroke): string {
    const o = strokeOutline(s);
    let d = this.#outlineD.get(o);
    if (d === undefined) {
      d = pathToSvgD(o);
      this.#outlineD.set(o, d);
    }
    return d;
  }

  /**
   * 形を整える中の拡大プレビュー窓。編集ドラッグ (曲げる・動かす) の間だけ、ステージの上隅に出して、
   * 指・カーソルで隠れる操作点の周りを拡大して見せる (動かさない他の画・動かす前のゴースト・編集後の輪郭・操作点の十字)。
   * 出すかどうかは「いま編集ドラッグ中か」と設定 (prefs.editLoupe) だけで決める。対象の大きさでは出し分けない。
   * 窓は操作点の反対側の隅に置く (操作点が左半分なら右上、右半分なら左上)。ドラッグが終わる・取り消されると、すぐ隠す。
   */
  #renderLoupe(drag: EditDrag | null, dragged: Stroke | undefined, edited: PathCommand[] | null): void {
    if (!drag || !dragged || !edited || !this.#ctrl.prefs.editLoupe) {
      this.#hideLoupe();
      return;
    }
    const ppe = (this.#size * this.#view.zoom) / 1000; // 画面上の 1 EM [px]
    if (!drag.loupeOn) {
      if (Math.hypot(drag.dx, drag.dy) * ppe < LOUPE_START_PX) {
        this.#hideLoupe();
        return;
      }
      drag.loupeOn = true;
    }
    // 先に表示して、窓の実寸を測る (CSS で狭い画面では小さくなる。映す範囲の計算は実寸に合わせる)。レイアウトの無い環境では既定値
    this.#loupe.hidden = false;
    const facePx = this.#loupeSvg.getBoundingClientRect().width || LOUPE_PX;
    const boxPx = this.#loupe.getBoundingClientRect().width || facePx + 8;
    const raw = drag.raw;
    // 注目する点: 曲げているときは動かしている点、線全体を動かしているときは (編集後の) 線の中心
    let fx: number;
    let fy: number;
    if (drag.kind === 'bend') {
      const p = raw[drag.index]!;
      fx = p.x;
      fy = p.y;
    } else {
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (const p of raw) {
        x0 = Math.min(x0, p.x);
        x1 = Math.max(x1, p.x);
        y0 = Math.min(y0, p.y);
        y1 = Math.max(y1, p.y);
      }
      fx = (x0 + x1) / 2;
      fy = (y0 + y1) / 2;
    }
    // 窓の隅: 注目点の画面上の位置 (ステージ内の x) の反対側。中央付近では前の隅を保つ (ヒステリシス)
    const stage = this.el.getBoundingClientRect();
    const pr = this.#paper.getBoundingClientRect();
    const fr = this.#frame;
    const screenX = pr.left + ((fx - fr.x) / fr.w) * pr.width - stage.left;
    const mid = stage.width / 2;
    // 余白は、窓の端から操作点まで (左右どちらの隅でも) 少なくとも 18px 空く範囲に収める (窓が広いと、中央付近では重なってしまうため)
    const margin = Math.max(0, Math.min(stage.width * LOUPE_SIDE_HYSTERESIS, mid - boxPx - 18));
    let side = drag.loupeSide;
    if (side === null) side = screenX < mid ? 'right' : 'left';
    else if (side === 'right' && screenX > mid + margin) side = 'left';
    else if (side === 'left' && screenX < mid - margin) side = 'right';
    drag.loupeSide = side;
    this.#loupe.classList.toggle('is-left', side === 'left');
    this.#loupe.classList.toggle('is-right', side === 'right');

    // 窓の範囲: 注目点を中心に、画面に見えている大きさの `magnify` 倍 (zoom が大きいほど等倍に近づく) で、窓の一辺が入る EM の幅
    const zoom = this.#view.zoom;
    const magnify = loupeMagnify(zoom);
    const span = loupeSpanEm(facePx, this.#size, zoom);
    const n = (v: number): string => v.toFixed(3);
    const svg = this.#loupeSvg;
    svg.setAttribute('viewBox', `${n(fx - span / 2)} ${n(fy - span / 2)} ${n(span)} ${n(span)}`);
    clear(svg);
    // 基準線 (紙のガイドと同じ設定・同じ線)。画の奥に描く
    const guides = svgEl('g', { class: 'loupe-guides' });
    this.#appendGuideLines(guides, false);
    svg.append(guides);
    for (const s of this.#ctrl.currentStrokes) {
      if (s.id === drag.id || !s.visible) continue;
      svg.append(svgEl('path', { class: 'loupe-stroke', fill: s.color, d: this.#outlineToD(s) }));
    }
    svg.append(svgEl('path', { class: 'loupe-ghost', d: this.#outlineToD(dragged) }));
    svg.append(svgEl('path', { class: 'loupe-edited', fill: dragged.color, d: pathToSvgD(edited) }));
    const arm = 12 / (magnify * ppe); // 十字の腕の長さ: 画面上で約 12px
    const cross = `M${n(fx - arm)} ${n(fy)}H${n(fx + arm)}M${n(fx)} ${n(fy - arm)}V${n(fy + arm)}`;
    svg.append(svgEl('path', { class: 'loupe-cross-halo', d: cross }));
    svg.append(svgEl('path', { class: 'loupe-cross', d: cross }));
  }

  #handleIndices(s: { id: number; rawPoints: readonly RawPoint[] }): number[] {
    const c = this.#handleCache;
    if (c && c.id === s.id && c.len === s.rawPoints.length) return c.idx;
    const idx = pickHandleIndices(s.rawPoints);
    this.#handleCache = { id: s.id, len: s.rawPoints.length, idx };
    return idx;
  }

  /** 選択中の頂点 (対象のストロークで、添字が有効なときだけ) */
  #validSelNode(s: { id: number; rawPoints: readonly RawPoint[] }): number | null {
    const n = this.#selNode;
    return n && n.id === s.id && n.index >= 0 && n.index < s.rawPoints.length ? n.index : null;
  }

  /** 形を整えるモード: 対象の中心線 (点線) と、頂点移動のつまみ (代表点) を重ねる。ドラッグ中は編集後の位置と、元の形のゴースト。 */
  #renderEdit(): void {
    clear(this.#edit);
    const id = this.#ctrl.pathEditTargetId;
    if (id === null || this.#anim) return;
    const s = this.#ctrl.currentStrokes.find((x) => x.id === id);
    if (!s || s.rawPoints.length < 2) return;
    const drag = this.#editDrag;
    const raw = drag?.raw ?? s.rawPoints;
    const u = 1000 / (this.#size * this.#view.zoom);
    const line = (pts: readonly RawPoint[]): string => pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ');
    if (drag) {
      // 動かす前の形を薄く残して、変化量を見比べやすくする
      this.#edit.append(svgEl('path', { class: 'edit-ghost', d: pathToSvgD(strokeOutline(s)), 'vector-effect': 'non-scaling-stroke' }));
      this.#edit.append(svgEl('path', { class: 'edit-ghost-line', d: line(s.rawPoints), 'vector-effect': 'non-scaling-stroke' }));
    }
    this.#edit.append(svgEl('path', { class: 'edit-line', d: line(raw), 'vector-effect': 'non-scaling-stroke' }));
    const sel = this.#validSelNode(s);
    const shown = new Set(this.#handleIndices(s));
    if (sel !== null) shown.add(sel);
    for (const i of shown) {
      const p = raw[i]!;
      const active = drag?.kind === 'bend' && drag.index === i;
      const cls = `edit-node${active ? ' is-active' : ''}${sel === i ? ' is-selected' : ''}`;
      this.#edit.append(svgEl('circle', { class: cls, cx: p.x, cy: p.y, r: (sel === i ? 8 : 6) * u }));
    }
  }

  /**
   * 形を整えるモードでのポインタ押下。つまみ (代表点) をつかめば曲げ、線をつかめば移動。
   * どちらでもない余白からは相対ドラッグ: 選択中の頂点があればそれを、無ければ線全体を、動かした量だけ動かす
   * (指が文字を隠さない)。余白を押しても、別のつまみが勝手に選ばれることはない。
   */
  #beginEdit(e: PointerEvent, id: number): void {
    const s = this.#ctrl.currentStrokes.find((x) => x.id === id);
    if (!s || s.rawPoints.length < 2) return;
    const pos = this.#toEm(e);
    const u = 1000 / (this.#size * this.#view.zoom);
    let node = -1;
    let best = NODE_HIT_PX * u; // つまみをつかめる半径 (画面上で一定)
    for (const i of this.#handleIndices(s)) {
      const d = Math.hypot(s.rawPoints[i]!.x - pos.x, s.rawPoints[i]!.y - pos.y);
      if (d < best) {
        best = d;
        node = i;
      }
    }
    let kind: 'bend' | 'move' = 'bend';
    let index = node;
    let relative = false;
    if (node < 0) {
      const halfWidthEm = (s.options.baseWidth * (1000 / s.options.canvasPx)) / 2;
      if (distanceToPolyline(s.rawPoints, pos) <= Math.max(16 * u, halfWidthEm + 8 * u)) {
        kind = 'move';
      } else {
        relative = true;
        const sel = this.#validSelNode(s);
        if (sel !== null) index = sel;
        else kind = 'move';
      }
    }
    e.preventDefault();
    this.#editDrag = { id, pointerId: e.pointerId, kind, index, node, relative, start: { x: pos.x, y: pos.y }, dx: 0, dy: 0, raw: s.rawPoints, loupeSide: null, loupeOn: false };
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
    this.#hideLoupe(); // 取り消し (2 本指ジェスチャ・別の画に切り替え・アニメーション) では、すぐ隠す
    this.#layered.renderPreview(null);
    this.requestRender();
  }

  #renderGuides(): void {
    clear(this.#guides);
    // 枠の外 (余白): 書ける範囲 [0, 送り幅] × [0, 1000] の外側を薄く塗って、EM の枠との違いが分かるようにする
    const fr = this.#frame;
    if (fr.x !== 0 || fr.y !== 0 || fr.w !== 1000 || fr.h !== 1000) {
      const W = Math.max(1000, this.#ctrl.advanceWidth);
      this.#guides.append(svgEl('path', { class: 'paper-bleed', 'fill-rule': 'evenodd', d: `M${fr.x} ${fr.y}h${fr.w}v${fr.h}h${-fr.w}z M0 0h${W}v1000h${-W}z` }));
    }
    // 合字の下絵ガイド: 構成する各文字を、スロット (1000 ÷ 文字数) の幅へ横に縮めて薄く並べる (書き出しには含まれない)
    for (const u of this.#ctrl.underlay() ?? []) {
      // 合字は、送り幅 (1000 を超えるとき) いっぱいに等分する。異体字 (1 スロット) は横に縮めない
      const total = u.count > 1 ? Math.max(1000, this.#ctrl.advanceWidth) : 1000;
      const slotW = total / u.count;
      const g = svgEl('g', { class: 'underlay', 'data-slot': u.slot, transform: `translate(${slotW * u.slot} 0) scale(${slotW / 1000} 1)` });
      for (const s of u.strokes) g.append(svgEl('path', { class: 'underlay-path', d: pathToSvgD(strokeOutline(s)) }));
      this.#guides.append(g);
      if (u.slot > 0) this.#guides.append(svgEl('line', { class: 'underlay-split', x1: slotW * u.slot, y1: 0, x2: slotW * u.slot, y2: 1000, 'vector-effect': 'non-scaling-stroke' }));
    }
    this.#appendGuideLines(this.#guides, true);
  }

  /**
   * 基準線 (送り幅の右端・EM の枠・字面・ベースライン・中心線) を `target` に足す。表示するものは設定 (`prefs.guide*`) に従う。
   * 紙のガイドと、形を整える中の拡大プレビュー窓の中のガイドが、同じ線・同じ設定・同じ見た目になるよう共有する。
   * `withLabel` は送り幅の数字 (紙には出し、拡大窓には出さない: 文字が EM 単位の大きさで、窓では不釣り合いに大きくなるため)。
   */
  #appendGuideLines(target: SVGElement, withLabel: boolean): void {
    const p = this.#ctrl.prefs;
    const m = metricsOf(this.#ctrl.project);
    const shapes = guideShapes(
      { em: p.guideEm, face: p.guideFace, baseline: p.guideBaseline, center: p.guideCenter },
      { ascender: m.ascender, unitsPerEm: m.unitsPerEm },
    );
    // 送り幅の右端ガイド線 (EM の枠と同じ表示の切り替えに従う)。紙は送り幅まで伸びるので、1000 を超えてもそのままの位置に引く
    if (p.guideEm) {
      const aw = this.#ctrl.advanceWidth;
      target.append(svgEl('line', { class: 'guide-advance', x1: aw, y1: this.#frame.y, x2: aw, y2: this.#frame.y + this.#frame.h, 'vector-effect': 'non-scaling-stroke' }));
      if (withLabel) {
        const label = svgEl('text', { class: 'guide-advance-label', x: Math.max(aw - 8, 8), y: 30, 'text-anchor': 'end' });
        label.textContent = `送り幅 ${aw}`;
        target.append(label);
      }
    }
    for (const g of shapes) {
      const common = { class: `guide guide-${g.id}`, 'vector-effect': 'non-scaling-stroke' };
      target.append(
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
    this.#layered.resize(this.#size, dpr * this.#view.zoom, { maxDpr: 6 }, this.#frame);
  }

  #applyView(rebufferSoon: boolean): void {
    this.#paper.style.transform = viewTransformCss(this.#view);
    this.#fit.hidden = this.#isFit();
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
    const f = this.#frame;
    const x = f.x + ((e.clientX - r.left) / (r.width || 1)) * f.w;
    const y = f.y + ((e.clientY - r.top) / (r.height || 1)) * f.h;
    // 紙の内側 (大きなグリフでは余白を含む) なら、そこから描き始められる
    return { x, y, inside: x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h };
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
        this.#cancelEditDrag();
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
      this.#hideLoupe(); // 指を離したら、すぐ隠す (次の描画を待たない)
      this.#layered.renderPreview(null);
      // 動きが小さすぎるもの (ただのタップ) は形を変えない。つまみのタップは頂点の選択 (もう一度で解除)、それ以外のタップは選択の解除。
      // 1 回のドラッグ = 1 回の Undo
      if (Math.hypot(ed.dx, ed.dy) >= 0.5) {
        if (ed.kind === 'bend') {
          this.#selNode = { id: ed.id, index: ed.index }; // 曲げた頂点を選択のまま残す (続けて余白から動かせる)
          this.#ctrl.bendStroke(ed.id, ed.index, ed.dx, ed.dy);
        } else this.#ctrl.translateStroke(ed.id, ed.dx, ed.dy);
      } else {
        const same = ed.node >= 0 && this.#selNode?.id === ed.id && this.#selNode.index === ed.node;
        this.#selNode = ed.node >= 0 && !same ? { id: ed.id, index: ed.node } : null;
        this.requestRender();
      }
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
      this.#view = zoomAt(this.#view, Math.exp(-e.deltaY * 0.0125), q, { x: r.width / 2, y: r.height / 2 }, this.#paperPx());
    } else {
      this.#view = panBy(this.#view, -e.deltaX, -e.deltaY, this.#paperPx());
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
      if (a.kind === 'pan') this.#view = panBy(this.#view, a.dx, a.dy, this.#paperPx());
      else if (a.kind === 'zoom') {
        this.#view = zoomAt(this.#view, a.factor, { x: a.cx - r.left, y: a.cy - r.top }, { x: r.width / 2, y: r.height / 2 }, this.#paperPx());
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
