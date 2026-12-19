import { buildStrokeOutline, sanitizeStrokeOptions, type PathCommand, type RawPoint, type StrokeOptions } from '@rhizochroma/core';
import { sanitizeFontSettings, type FontSettings } from './fontSettings';
import type { HistoryAction as Action, HistoryEntry, HistoryStacks as History, RebuildState } from './history';
import { activeVariant, createCanvasForCodePoint, createLigatureCanvas, createVariationCanvas, type Canvas, type LigatureRule, type Project, type Stroke, type Variant } from './schema';
import { insertAt, removeAt, updateOptionsById } from './strokeList';
import { popLast, purgeGlyph as purgeGlyphList, restoreVariant as restoreVariantBox, softDeleteOne, softDeleteVariantSafe } from './trash';
import { NOTDEF_KEY, glyphKey, isLigatureSequence, isUnicodeScalar, isVariationSequence, ligaKey, parseLigaKey, variationKey } from './unicode';

/** 送り幅の上限 (EM 1000 基準)。合字の横長のグリフでも足りる大きさ */
export const MAX_ADVANCE_WIDTH = 8000;

export interface StrokeInput {
  /** 描いたときに選んだプリセット名 (由来の表示用) */
  preset: string;
  /** 自己完結した設定 (presetToStrokeOptions で作る) */
  options: StrokeOptions;
  /** EM 論理座標の生入力列 (1 点以上) */
  rawPoints: readonly RawPoint[];
  color?: string;
}

export interface StoreOptions {
  /** 現在時刻 (ms)。テストで固定できる。 */
  now?: () => number;
  /** 各文字・各候補ごとの Undo 履歴の最大件数 (既定 500)。超えた分は古い方から捨てる。 */
  maxHistory?: number;
}

export type StoreListener = (project: Project, reason: string) => void;

const emptyVariant = (id: number, name: string): Variant => ({ id, name, deletedAt: null, strokes: [] });

/**
 * 非破壊プロジェクトストア。書き順保持配列・ピンポイント削除・パラメータ後付け変更・並べ替え・位置復元 Undo/Redo、
 * 採用候補 (Variants)、2 段階削除 (ゴミ箱 → 完全削除) を提供する。
 *
 * - Undo/Redo は **文字 × 採用候補ごとに独立**して持つ。別の文字・別の案の操作は互いに影響しない (Lean 定理23)。
 * - 履歴が空でも、採用中の候補に保存済みのストロークがあれば、Undo で最後の 1 画を取り消せる
 *   (リロード後・過去データを開いた直後のフォールバック Undo。Redo で元に戻る)。
 * - ストロークの操作はすべて「その文字の採用中の候補」に対して行う。
 * - ストローク ID・候補 ID はプロジェクト全体で単調増加し、Undo でも再利用されない。
 * - cachedOutline は rawPoints + options から確定モード (final) で再構築する。
 */
export class ProjectStore {
  #project: Project;
  readonly #hist = new Map<string, History>();
  readonly #listeners = new Set<StoreListener>();
  readonly #now: () => number;
  readonly #maxHistory: number;

  constructor(project: Project, opts: StoreOptions = {}) {
    this.#project = project;
    this.#now = opts.now ?? Date.now;
    this.#maxHistory = Math.max(1, opts.maxHistory ?? 500);
  }

  get project(): Project {
    return this.#project;
  }

  subscribe(listener: StoreListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  getCanvas(key: string): Canvas | undefined {
    return this.#project.canvases[key];
  }

  /** 履歴がある、または採用中の候補に保存済みのストロークがある (フォールバック Undo)。 */
  canUndo(key: string): boolean {
    const c = this.#project.canvases[key];
    if (!c) return false;
    const v = activeVariant(c);
    return (this.#hist.get(this.#hk(key, v.id))?.undo.length ?? 0) > 0 || v.strokes.length > 0;
  }
  canRedo(key: string): boolean {
    const c = this.#project.canvases[key];
    return c ? (this.#hist.get(this.#hk(key, activeVariant(c).id))?.redo.length ?? 0) > 0 : false;
  }

  /**
   * フォントの設定 (名前・メタデータ・ウェイトなど) を変える。`patch` の値が undefined / 空文字列のキーは取り除く。
   * 不正な値 (ベンダー ID・ウェイト) を渡した項目は変更を無視し、以前の値を保つ。変わらなければ false。履歴には載せない。
   */
  setFontSettings(patch: Partial<Record<keyof FontSettings, string | number | undefined>>): boolean {
    const merged: Record<string, unknown> = { ...(this.#project.metadata.font ?? {}) };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || (typeof v === 'string' && v.trim() === '')) {
        delete merged[k]; // 空にする = 設定から外す (標準の値に戻る)
        continue;
      }
      // 不正な値 (ベンダー ID の 5 文字・範囲外のウェイトなど) は、その項目の変更を無視する (以前の有効な値は保つ)
      const one = sanitizeFontSettings({ [k]: v }).value as Record<string, unknown> | undefined;
      if (one && k in one) merged[k] = one[k];
    }
    const next = sanitizeFontSettings(merged).value;
    const cur = this.#project.metadata.font;
    if (JSON.stringify(next ?? null) === JSON.stringify(cur ?? null)) return false;
    const { font: _old, ...md } = this.#project.metadata;
    this.#project = { ...this.#project, metadata: { ...md, ...(next ? { font: next } : {}), updatedAt: new Date(this.#now()).toISOString() } };
    this.#notify('setFontSettings');
    return true;
  }

  /** プロジェクト名 (metadata.title)。フォントのファミリー名にも使われる。履歴には載せない。 */
  setTitle(title: string): boolean {
    const t = title.trim();
    if (t === '' || t === this.#project.metadata.title) return false;
    this.#project = { ...this.#project, metadata: { ...this.#project.metadata, title: t, updatedAt: new Date(this.#now()).toISOString() } };
    this.#notify('setTitle');
    return true;
  }

  // ---- 文字 ----

  /** 文字 (Unicode スカラ値) のキャンバスを用意してキーを返す。ゴミ箱にあれば復元する。履歴には載せない。 */
  ensureGlyph(cp: number): string {
    if (!isUnicodeScalar(cp)) throw new RangeError(`Not a Unicode scalar value: ${String(cp)}`);
    const key = glyphKey(cp);
    const existing = this.#project.canvases[key];
    if (!existing) {
      const vid = this.#project.nextVariantId;
      this.#project = {
        ...this.#project,
        nextVariantId: vid + 1,
        canvases: { ...this.#project.canvases, [key]: createCanvasForCodePoint(cp, vid) },
      };
      this.#notify('ensureGlyph');
    } else if (existing.deletedAt !== null) {
      this.restoreGlyph(key);
    }
    return key;
  }

  /** 文字ごとゴミ箱へ移す (ストロークは消えない)。`.notdef` は不可。 */
  softDeleteGlyph(key: string): boolean {
    const c = this.#project.canvases[key];
    if (!c || c.deletedAt !== null) return false;
    const next = softDeleteOne(key, { key, isNotdef: key === NOTDEF_KEY, deleted: false });
    if (!next.deleted) return false;
    this.#setCanvas(key, { ...c, deletedAt: this.#now() });
    this.#notify('softDeleteGlyph');
    return true;
  }

  restoreGlyph(key: string): boolean {
    const c = this.#project.canvases[key];
    if (!c || c.deletedAt === null) return false;
    this.#setCanvas(key, { ...c, deletedAt: null });
    // 合字の専用グリフを戻したときは、規則も (外れていれば) 戻す
    const seq = parseLigaKey(key);
    if (seq && !this.ligatures.some((r) => ligaKey(r.sequence) === key)) this.#setLigatures([...this.ligatures, { sequence: seq, target: key }]);
    this.#notify('restoreGlyph');
    return true;
  }

  /**
   * 文字の送り幅 (advanceWidth, EM 1000 基準) を変える。整数に丸め、0〜MAX_ADVANCE_WIDTH に収める。
   * 変わらない・存在しない・非有限なら false。Undo 履歴には載せない (文字の属性)。
   */
  setAdvanceWidth(key: string, width: number): boolean {
    const c = this.#project.canvases[key];
    if (!c || !Number.isFinite(width)) return false;
    const w = Math.min(Math.max(Math.round(width), 0), MAX_ADVANCE_WIDTH);
    if (w === c.advanceWidth) return false;
    this.#setCanvas(key, { ...c, advanceWidth: w });
    this.#notify('setAdvanceWidth');
    return true;
  }

  // ---- 異体字 (Unicode 異体字シーケンス: SVS / IVS)。専用グリフ `vs:…` だけで表す (規則の配列は持たない)。履歴には載せない ----

  /** 異体字の専用グリフを作る。すでにあれば作らず、そのキーを返す (ゴミ箱に入っていれば戻す)。送り幅の既定は基底文字の送り幅。 */
  addVariation(base: number, selector: number): { ok: true; key: string; created: boolean } | { ok: false; reason: 'invalid' } | { ok: false; reason: 'exists'; key: string } {
    if (!isVariationSequence(base, selector)) return { ok: false, reason: 'invalid' };
    const key = variationKey(base, selector);
    const existing = this.#project.canvases[key];
    if (existing) {
      if (existing.deletedAt !== null) this.restoreGlyph(key);
      return { ok: false, reason: 'exists', key };
    }
    const vid = this.#project.nextVariantId;
    const canvas = { ...createVariationCanvas(base, selector, vid), advanceWidth: this.#project.canvases[glyphKey(base)]?.advanceWidth ?? 1000 };
    this.#project = { ...this.#project, nextVariantId: vid + 1, canvases: { ...this.#project.canvases, [key]: canvas } };
    this.#notify('addVariation');
    return { ok: true, key, created: true };
  }

  /** 異体字の専用グリフをゴミ箱へ移す (ストロークは消えない。ゴミ箱から戻せる)。 */
  removeVariation(base: number, selector: number): boolean {
    if (!isVariationSequence(base, selector)) return false;
    return this.softDeleteGlyph(variationKey(base, selector));
  }

  // ---- 合字 (OpenType liga / GSUB LookupType 4)。履歴 (Undo) には載せない (文字の追加と同じ扱い) ----

  /** 合字の規則 (無ければ空) */
  get ligatures(): readonly LigatureRule[] {
    return this.#project.ligatures ?? [];
  }

  #setLigatures(list: LigatureRule[]): void {
    const { ligatures: _old, ...rest } = this.#project;
    this.#project = list.length > 0 ? { ...rest, ligatures: list } : rest;
  }

  /**
   * 合字を追加する。`targetCp` を省略すると専用の合字グリフ (`liga:…`) を作り、指定すると既存の Unicode グリフ
   * (無ければ作る。例: より → ゟ U+309F) への置換にする。同じ構成文字の規則が既にあれば作らず、その置換先を返す。
   */
  addLigature(
    sequence: readonly number[],
    targetCp?: number,
  ): { ok: true; key: string; created: boolean } | { ok: false; reason: 'invalid' } | { ok: false; reason: 'exists'; key: string } {
    if (!isLigatureSequence(sequence) || (targetCp !== undefined && !isUnicodeScalar(targetCp))) return { ok: false, reason: 'invalid' };
    const own = ligaKey(sequence);
    const existing = this.ligatures.find((r) => ligaKey(r.sequence) === own);
    if (existing) {
      if (this.#project.canvases[existing.target]?.deletedAt != null) this.restoreGlyph(existing.target);
      return { ok: false, reason: 'exists', key: existing.target };
    }
    let key: string;
    let created = false;
    if (targetCp === undefined) {
      key = own;
      const c = this.#project.canvases[key];
      if (!c) {
        const vid = this.#project.nextVariantId;
        this.#project = { ...this.#project, nextVariantId: vid + 1, canvases: { ...this.#project.canvases, [key]: createLigatureCanvas(sequence, vid) } };
        created = true;
      } else if (c.deletedAt !== null) {
        this.restoreGlyph(key); // 規則も戻る
      }
    } else {
      const before = Object.keys(this.#project.canvases).length;
      key = this.ensureGlyph(targetCp);
      created = Object.keys(this.#project.canvases).length > before;
    }
    if (!this.ligatures.some((r) => ligaKey(r.sequence) === own)) this.#setLigatures([...this.ligatures, { sequence: [...sequence], target: key }]);
    this.#notify('addLigature');
    return { ok: true, key, created };
  }

  /**
   * 合字の規則を外す。専用グリフはゴミ箱へ移す (ストロークは消えない。戻すと規則も戻る)。
   * 既存の Unicode グリフへの置換なら、規則だけを外す (そのグリフは残る)。
   */
  removeLigature(sequence: readonly number[]): boolean {
    if (!isLigatureSequence(sequence)) return false;
    const own = ligaKey(sequence);
    const rule = this.ligatures.find((r) => ligaKey(r.sequence) === own);
    if (!rule) return false;
    this.#setLigatures(this.ligatures.filter((r) => r !== rule));
    if (rule.target === own) this.softDeleteGlyph(own);
    this.#notify('removeLigature');
    return true;
  }

  /** 完全に削除する (元に戻せない)。`.notdef` は不可。確認ダイアログは呼び出し側の責任。 */
  purgeGlyph(key: string): boolean {
    const c = this.#project.canvases[key];
    if (!c) return false;
    const kept = purgeGlyphList(key, [{ key, isNotdef: key === NOTDEF_KEY, deleted: c.deletedAt !== null }]);
    if (kept.length > 0) return false;
    const { [key]: _removed, ...rest } = this.#project.canvases;
    this.#project = { ...this.#project, canvases: rest };
    // 完全に消したグリフを置換先にしている規則も外す
    if (this.ligatures.some((r) => r.target === key)) this.#setLigatures(this.ligatures.filter((r) => r.target !== key));
    for (const k of [...this.#hist.keys()]) if (k.startsWith(`${key}#`)) this.#hist.delete(k);
    this.#notify('purgeGlyph');
    return true;
  }

  // ---- 採用候補 (Variants) ----

  /**
   * 新しい案を作って採用する。duplicateFrom を渡すと、その案のストロークを複製 (新しい ID) する。
   * mapOptions を渡すと、複製したストロークの options を変換して輪郭を再構築する (Bold / Light の案の生成など)。
   */
  createVariant(
    key: string,
    opts: { name?: string; duplicateFrom?: number; mapOptions?: (o: StrokeOptions) => StrokeOptions } = {},
  ): Variant {
    const c = this.#canvas(key);
    const id = this.#project.nextVariantId;
    let nextStrokeId = this.#project.nextStrokeId;
    let strokes: Stroke[] = [];
    const src = opts.duplicateFrom === undefined ? undefined : c.variants.find((v) => v.id === opts.duplicateFrom);
    if (src) {
      strokes = src.strokes.map((s) => {
        const rawPoints = s.rawPoints.map((p) => ({ ...p }));
        if (!opts.mapOptions) {
          return { ...s, id: nextStrokeId++, rawPoints, ...(s.cachedOutline ? { cachedOutline: s.cachedOutline.map((x) => ({ ...x })) } : {}) };
        }
        // ウェイト変形などで options を変えた複製: rawPoints はそのまま、輪郭だけ再構築する (非破壊)
        const options = sanitizeStrokeOptions(opts.mapOptions(s.options));
        return { ...s, id: nextStrokeId++, options, rawPoints, cachedOutline: buildStrokeOutline(rawPoints, options, { final: true, simplify: true }) };
      });
    }
    const variant: Variant = { id, name: opts.name?.trim() || `案${c.variants.length + 1}`, deletedAt: null, strokes };
    this.#project = { ...this.#project, nextVariantId: id + 1, nextStrokeId };
    this.#setCanvas(key, { ...c, activeVariantId: id, variants: [...c.variants, variant] });
    this.#notify('createVariant');
    return variant;
  }

  /** 採用する案を切り替える (ゴミ箱にある案は不可)。 */
  setActiveVariant(key: string, vid: number): boolean {
    const c = this.#canvas(key);
    if (c.activeVariantId === vid || !c.variants.some((v) => v.id === vid && v.deletedAt === null)) return false;
    this.#setCanvas(key, { ...c, activeVariantId: vid });
    this.#notify('setActiveVariant');
    return true;
  }

  renameVariant(key: string, vid: number, name: string): boolean {
    const c = this.#canvas(key);
    const trimmed = name.trim();
    if (trimmed === '' || !c.variants.some((v) => v.id === vid)) return false;
    this.#setCanvas(key, { ...c, variants: c.variants.map((v) => (v.id === vid ? { ...v, name: trimmed } : v)) });
    this.#notify('renameVariant');
    return true;
  }

  /**
   * 案をゴミ箱へ移す (ストロークは消えない)。常に有効な案が 1 つ以上ある状態を保つ:
   * 最後の有効な案を消したときは、空の新しい案を補充して採用する (Lean 定理25)。
   */
  softDeleteVariant(key: string, vid: number): boolean {
    const c = this.#canvas(key);
    if (!c.variants.some((v) => v.id === vid && v.deletedAt === null)) return false;
    const fid = this.#project.nextVariantId;
    const next = softDeleteVariantSafe(vid, emptyVariant(fid, `案${c.variants.length + 1}`), c, this.#now());
    this.#project = { ...this.#project, nextVariantId: fid + 1 };
    this.#setCanvas(key, { ...c, activeVariantId: next.activeVariantId, variants: next.variants });
    this.#notify('softDeleteVariant');
    return true;
  }

  /** ゴミ箱から案を戻す。いま採用中の案は上書きせず、共存させる (Lean 定理26)。 */
  restoreVariant(key: string, vid: number): boolean {
    const c = this.#canvas(key);
    if (!c.variants.some((v) => v.id === vid && v.deletedAt !== null)) return false;
    const next = restoreVariantBox(vid, c);
    this.#setCanvas(key, { ...c, variants: next.variants });
    this.#notify('restoreVariant');
    return true;
  }

  /** ゴミ箱にある案を完全に削除する (元に戻せない)。有効な案は消せない。 */
  purgeVariant(key: string, vid: number): boolean {
    const c = this.#canvas(key);
    if (!c.variants.some((v) => v.id === vid && v.deletedAt !== null)) return false;
    this.#setCanvas(key, { ...c, variants: c.variants.filter((v) => v.id !== vid) });
    this.#hist.delete(this.#hk(key, vid));
    this.#notify('purgeVariant');
    return true;
  }

  // ---- ストローク (採用中の案に対する操作) ----

  addStroke(key: string, input: StrokeInput, index?: number): Stroke {
    const { vid, strokes } = this.#active(key);
    if (input.rawPoints.length === 0) throw new RangeError('rawPoints must not be empty');
    const options = sanitizeStrokeOptions(input.options);
    const rawPoints = input.rawPoints.map((p) => ({ ...p }));
    const stroke: Stroke = {
      id: this.#project.nextStrokeId,
      createdAt: this.#now(),
      visible: true,
      color: input.color ?? '#000000',
      preset: input.preset,
      options,
      rawPoints,
      cachedOutline: buildStrokeOutline(rawPoints, options, { final: true, simplify: true }),
    };
    const at = Math.min(Math.max(Math.trunc(index ?? strokes.length), 0), strokes.length);
    this.#project = { ...this.#project, nextStrokeId: stroke.id + 1 };
    this.#setStrokes(key, vid, insertAt(at, stroke, strokes));
    this.#commit({ kind: 'add', key, vid, index: at, stroke }, 'addStroke');
    return stroke;
  }

  /** 特定の 1 画だけを削除する。他のストロークは一切変更されない。 */
  deleteStroke(key: string, id: number): Stroke | null {
    const { vid, strokes } = this.#active(key);
    const index = strokes.findIndex((s) => s.id === id);
    const removed = removeAt(index, strokes);
    if (!removed) return null;
    const [stroke, rest] = removed;
    this.#setStrokes(key, vid, rest);
    this.#commit({ kind: 'delete', key, vid, index, stroke }, 'deleteStroke');
    return stroke;
  }

  /** プリセットや太さなどを後付けで変更し、rawPoints から輪郭を再構築する。書き順・ID は不変。 */
  updateStroke(key: string, id: number, patch: { preset?: string; options?: StrokeOptions; rawPoints?: readonly RawPoint[] }): boolean {
    const { vid, strokes } = this.#active(key);
    const cur = strokes.find((s) => s.id === id);
    if (!cur) return false;
    const options = patch.options ? sanitizeStrokeOptions(patch.options) : cur.options;
    const before: RebuildState = {
      preset: cur.preset,
      options: cur.options,
      rawPoints: cur.rawPoints,
      cachedOutline: cur.cachedOutline ?? buildStrokeOutline(cur.rawPoints, cur.options, { final: true, simplify: true }),
    };
    const rawPoints = patch.rawPoints ? patch.rawPoints.map((p) => ({ ...p })) : cur.rawPoints;
    const after: RebuildState = {
      preset: patch.preset ?? cur.preset,
      options,
      rawPoints,
      cachedOutline: buildStrokeOutline(rawPoints, options, { final: true, simplify: true }),
    };
    this.#applyState(key, vid, id, after);
    this.#commit({ kind: 'update', key, vid, id, before, after }, 'updateStroke');
    return true;
  }

  /** 書き順の並べ替え。toIndex は 0..length-1 に丸める。 */
  moveStroke(key: string, id: number, toIndex: number): boolean {
    const { vid, strokes } = this.#active(key);
    const from = strokes.findIndex((s) => s.id === id);
    if (from < 0) return false;
    const to = Math.min(Math.max(Math.trunc(toIndex), 0), strokes.length - 1);
    if (to === from) return false;
    this.#move(key, vid, id, to);
    this.#commit({ kind: 'move', key, vid, id, from, to }, 'moveStroke');
    return true;
  }

  setStrokeVisible(key: string, id: number, visible: boolean): boolean {
    const { vid, strokes } = this.#active(key);
    const cur = strokes.find((s) => s.id === id);
    if (!cur || cur.visible === visible) return false;
    this.#setVisible(key, vid, id, visible);
    this.#commit({ kind: 'visible', key, vid, id, before: cur.visible, after: visible }, 'setStrokeVisible');
    return true;
  }

  /** 全ストロークの cachedOutline を再構築する (アルゴリズム更新後など)。履歴には載せない。 */
  rebuildAllOutlines(): number {
    let count = 0;
    const canvases: Record<string, Canvas> = {};
    for (const [key, c] of Object.entries(this.#project.canvases)) {
      canvases[key] = {
        ...c,
        variants: c.variants.map((v) => ({
          ...v,
          strokes: v.strokes.map((s) => {
            count++;
            return { ...s, cachedOutline: buildStrokeOutline(s.rawPoints, s.options, { final: true, simplify: true }) };
          }),
        })),
      };
    }
    this.#project = { ...this.#project, canvases };
    this.#notify('rebuildAllOutlines');
    return count;
  }

  // ---- Undo / Redo (文字 × 採用候補ごとに独立) ----

  undo(key: string): boolean {
    const c = this.#project.canvases[key];
    if (!c) return false;
    const { vid, strokes } = this.#active(key);
    const h = this.#h(key, vid);
    let a = h.undo.pop();
    if (!a) {
      // フォールバック Undo: 履歴が空でも、保存済みの最後の 1 画を取り消す (Lean 定理22 popLast)
      const popped = popLast(strokes);
      if (!popped) return false;
      a = { kind: 'add', key, vid, index: strokes.length - 1, stroke: popped[1] };
    }
    this.#apply(a, 'undo');
    h.redo.push(a);
    this.#notify('undo');
    return true;
  }

  redo(key: string): boolean {
    const c = this.#project.canvases[key];
    if (!c) return false;
    const { vid } = this.#active(key);
    const h = this.#h(key, vid);
    const a = h.redo.pop();
    if (!a) return false;
    this.#apply(a, 'redo');
    h.undo.push(a);
    this.#notify('redo');
    return true;
  }

  // ---- 履歴の永続化 (history.ts) ----

  /**
   * いまの Undo / Redo 履歴を、保存用に取り出す (複製ではなく参照を含む。直列化して使う)。
   * **最後に触った順** (先頭が最も古い)。空の履歴と、すでに存在しない文字・案 (完全削除したもの) の履歴は含めない。
   */
  exportHistory(): HistoryEntry[] {
    const out: HistoryEntry[] = [];
    for (const [hk, h] of this.#hist) {
      if (h.undo.length === 0 && h.redo.length === 0) continue;
      const i = hk.lastIndexOf('#');
      const key = hk.slice(0, i);
      const vid = Number(hk.slice(i + 1));
      const canvas = this.#project.canvases[key];
      if (!canvas || !canvas.variants.some((v) => v.id === vid)) continue;
      out.push({ key, vid, undo: [...h.undo], redo: [...h.redo] });
    }
    return out;
  }

  /**
   * 保存しておいた履歴で、いまの履歴を置き換える (起動時の復元用。通知はしない)。
   * 呼び出し側が `parseHistory` で、いまのプロジェクトと整合することを確かめたものだけを渡すこと。
   * 渡した順 (古い→新しい) をそのまま「最後に触った順」にする。各スタックは `maxHistory` 件に収める。
   */
  importHistory(entries: readonly HistoryEntry[]): void {
    this.#hist.clear();
    for (const e of entries) {
      if (!this.#project.canvases[e.key]?.variants.some((v) => v.id === e.vid)) continue;
      this.#hist.set(this.#hk(e.key, e.vid), { undo: e.undo.slice(-this.#maxHistory), redo: e.redo.slice(-this.#maxHistory) });
    }
  }

  // ---- internals ----

  #hk(key: string, vid: number): string {
    return `${key}#${vid}`;
  }
  /** 履歴を取り出す。触れたものは Map の末尾へ移し、「最後に触った順」を保つ (保存するとき、古い文字から先に捨てるため)。 */
  #h(key: string, vid: number): History {
    const k = this.#hk(key, vid);
    let h = this.#hist.get(k);
    if (h) this.#hist.delete(k);
    else h = { undo: [], redo: [] };
    this.#hist.set(k, h);
    return h;
  }

  #canvas(key: string): Canvas {
    const c = this.#project.canvases[key];
    if (!c) throw new RangeError(`Unknown canvas: ${key}`);
    return c;
  }
  #active(key: string): { vid: number; strokes: readonly Stroke[] } {
    const v = activeVariant(this.#canvas(key));
    return { vid: v.id, strokes: v.strokes };
  }
  #variantStrokes(key: string, vid: number): readonly Stroke[] {
    return this.#canvas(key).variants.find((v) => v.id === vid)?.strokes ?? [];
  }

  #setCanvas(key: string, canvas: Canvas): void {
    this.#project = {
      ...this.#project,
      metadata: { ...this.#project.metadata, updatedAt: new Date(this.#now()).toISOString() },
      canvases: { ...this.#project.canvases, [key]: canvas },
    };
  }
  #setStrokes(key: string, vid: number, strokes: Stroke[]): void {
    const c = this.#canvas(key);
    this.#setCanvas(key, { ...c, variants: c.variants.map((v) => (v.id === vid ? { ...v, strokes } : v)) });
  }

  #applyState(key: string, vid: number, id: number, state: RebuildState): void {
    const next = updateOptionsById(this.#variantStrokes(key, vid), id, state.options).map((s) =>
      s.id === id ? { ...s, preset: state.preset, rawPoints: state.rawPoints, cachedOutline: state.cachedOutline } : s,
    );
    this.#setStrokes(key, vid, next);
  }
  #setVisible(key: string, vid: number, id: number, visible: boolean): void {
    this.#setStrokes(key, vid, this.#variantStrokes(key, vid).map((s) => (s.id === id ? { ...s, visible } : s)));
  }
  #move(key: string, vid: number, id: number, toIndex: number): void {
    const strokes = this.#variantStrokes(key, vid);
    const removed = removeAt(strokes.findIndex((s) => s.id === id), strokes);
    if (removed) this.#setStrokes(key, vid, insertAt(toIndex, removed[0], removed[1]));
  }
  #remove(key: string, vid: number, id: number): void {
    const strokes = this.#variantStrokes(key, vid);
    const removed = removeAt(strokes.findIndex((s) => s.id === id), strokes);
    if (removed) this.#setStrokes(key, vid, removed[1]);
  }

  #apply(a: Action, dir: 'undo' | 'redo'): void {
    switch (a.kind) {
      case 'add':
        if (dir === 'undo') this.#remove(a.key, a.vid, a.stroke.id);
        else this.#setStrokes(a.key, a.vid, insertAt(a.index, a.stroke, this.#variantStrokes(a.key, a.vid)));
        break;
      case 'delete':
        // Undo は元の書き順位置へ挿入して完全復元する (Lean 定理8)
        if (dir === 'undo') this.#setStrokes(a.key, a.vid, insertAt(a.index, a.stroke, this.#variantStrokes(a.key, a.vid)));
        else this.#remove(a.key, a.vid, a.stroke.id);
        break;
      case 'update':
        this.#applyState(a.key, a.vid, a.id, dir === 'undo' ? a.before : a.after);
        break;
      case 'move':
        this.#move(a.key, a.vid, a.id, dir === 'undo' ? a.from : a.to);
        break;
      case 'visible':
        this.#setVisible(a.key, a.vid, a.id, dir === 'undo' ? a.before : a.after);
        break;
    }
  }

  #commit(a: Action, reason: string): void {
    const h = this.#h(a.key, a.vid);
    h.undo.push(a);
    if (h.undo.length > this.#maxHistory) h.undo.shift();
    h.redo = [];
    this.#notify(reason);
  }

  #notify(reason: string): void {
    for (const l of this.#listeners) l(this.#project, reason);
  }
}
