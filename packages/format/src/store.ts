import { buildStrokeOutline, sanitizeStrokeOptions, type PathCommand, type RawPoint, type StrokeOptions } from '@rhizochroma/core';
import { createCanvasForCodePoint, type Canvas, type Project, type Stroke } from './schema';
import { insertAt, removeAt, updateOptionsById } from './strokeList';
import { glyphKey, isUnicodeScalar } from './unicode';

export interface StrokeInput {
  /** 描いたときに選んだプリセット名 (由来の表示用) */
  preset: string;
  /** 自己完結した設定 (presetToStrokeOptions で作る) */
  options: StrokeOptions;
  /** EM 論理座標の生入力列 (1 点以上) */
  rawPoints: readonly RawPoint[];
  color?: string;
}

interface RebuildState {
  preset: string;
  options: StrokeOptions;
  cachedOutline: PathCommand[];
}

type Action =
  | { kind: 'add'; key: string; index: number; stroke: Stroke }
  | { kind: 'delete'; key: string; index: number; stroke: Stroke }
  | { kind: 'update'; key: string; id: number; before: RebuildState; after: RebuildState }
  | { kind: 'move'; key: string; id: number; from: number; to: number }
  | { kind: 'visible'; key: string; id: number; before: boolean; after: boolean };

export interface StoreOptions {
  /** 現在時刻 (ms)。テストで固定できる。 */
  now?: () => number;
  /** Undo 履歴の最大件数 (既定 500)。超えた分は古い方から捨てる。 */
  maxHistory?: number;
}

export type StoreListener = (project: Project, reason: string) => void;

/**
 * 非破壊プロジェクトストア。書き順保持配列・ピンポイント削除・パラメータ後付け変更・並べ替え・
 * 位置復元 Undo/Redo を提供する (Lean 定理5〜8)。
 *
 * - Project は変更のたびに新しいオブジェクトに置き換わる (UI は参照比較で更新できる)。
 * - 削除の Undo は元の書き順位置 (index) へ挿入して完全復元する。
 * - ストローク ID はプロジェクト全体で単調増加し、Undo でも再利用されない。
 * - cachedOutline は rawPoints + options から確定モード (final) で再構築する。
 */
export class ProjectStore {
  #project: Project;
  #undo: Action[] = [];
  #redo: Action[] = [];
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
  get canUndo(): boolean {
    return this.#undo.length > 0;
  }
  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  subscribe(listener: StoreListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  getCanvas(key: string): Canvas | undefined {
    return this.#project.canvases[key];
  }

  /** 文字 (Unicode スカラ値) のキャンバスを用意してキーを返す。履歴には載せない。 */
  ensureGlyph(cp: number): string {
    if (!isUnicodeScalar(cp)) throw new RangeError(`Not a Unicode scalar value: ${String(cp)}`);
    const key = glyphKey(cp);
    if (!this.#project.canvases[key]) {
      this.#project = {
        ...this.#project,
        canvases: { ...this.#project.canvases, [key]: createCanvasForCodePoint(cp) },
      };
      this.#notify('ensureGlyph');
    }
    return key;
  }

  addStroke(key: string, input: StrokeInput, index?: number): Stroke {
    const strokes = this.#strokes(key);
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
    this.#setStrokes(key, insertAt(at, stroke, strokes));
    this.#commit({ kind: 'add', key, index: at, stroke }, 'addStroke');
    return stroke;
  }

  /** 特定の 1 画だけを削除する。他のストロークは一切変更されない。 */
  deleteStroke(key: string, id: number): Stroke | null {
    const strokes = this.#strokes(key);
    const index = strokes.findIndex((s) => s.id === id);
    const removed = removeAt(index, strokes);
    if (!removed) return null;
    const [stroke, rest] = removed;
    this.#setStrokes(key, rest);
    this.#commit({ kind: 'delete', key, index, stroke }, 'deleteStroke');
    return stroke;
  }

  /** プリセットや太さなどを後付けで変更し、rawPoints から輪郭を再構築する。書き順・ID は不変。 */
  updateStroke(key: string, id: number, patch: { preset?: string; options?: StrokeOptions }): boolean {
    const strokes = this.#strokes(key);
    const cur = strokes.find((s) => s.id === id);
    if (!cur) return false;
    const options = patch.options ? sanitizeStrokeOptions(patch.options) : cur.options;
    const before: RebuildState = {
      preset: cur.preset,
      options: cur.options,
      cachedOutline: cur.cachedOutline ?? buildStrokeOutline(cur.rawPoints, cur.options, { final: true, simplify: true }),
    };
    const after: RebuildState = {
      preset: patch.preset ?? cur.preset,
      options,
      cachedOutline: buildStrokeOutline(cur.rawPoints, options, { final: true, simplify: true }),
    };
    this.#applyState(key, id, after);
    this.#commit({ kind: 'update', key, id, before, after }, 'updateStroke');
    return true;
  }

  /** 書き順の並べ替え。toIndex は 0..length-1 に丸める。 */
  moveStroke(key: string, id: number, toIndex: number): boolean {
    const strokes = this.#strokes(key);
    const from = strokes.findIndex((s) => s.id === id);
    if (from < 0) return false;
    const to = Math.min(Math.max(Math.trunc(toIndex), 0), strokes.length - 1);
    if (to === from) return false;
    this.#move(key, id, to);
    this.#commit({ kind: 'move', key, id, from, to }, 'moveStroke');
    return true;
  }

  setStrokeVisible(key: string, id: number, visible: boolean): boolean {
    const cur = this.#strokes(key).find((s) => s.id === id);
    if (!cur || cur.visible === visible) return false;
    this.#setVisible(key, id, visible);
    this.#commit({ kind: 'visible', key, id, before: cur.visible, after: visible }, 'setStrokeVisible');
    return true;
  }

  /** 全ストロークの cachedOutline を再構築する (アルゴリズム更新後など)。履歴には載せない。 */
  rebuildAllOutlines(): number {
    let count = 0;
    const canvases: Record<string, Canvas> = {};
    for (const [key, c] of Object.entries(this.#project.canvases)) {
      canvases[key] = {
        ...c,
        strokes: c.strokes.map((s) => {
          count++;
          return { ...s, cachedOutline: buildStrokeOutline(s.rawPoints, s.options, { final: true, simplify: true }) };
        }),
      };
    }
    this.#project = { ...this.#project, canvases };
    this.#notify('rebuildAllOutlines');
    return count;
  }

  undo(): boolean {
    const a = this.#undo.pop();
    if (!a) return false;
    this.#apply(a, 'undo');
    this.#redo.push(a);
    this.#notify('undo');
    return true;
  }

  redo(): boolean {
    const a = this.#redo.pop();
    if (!a) return false;
    this.#apply(a, 'redo');
    this.#undo.push(a);
    this.#notify('redo');
    return true;
  }

  // ---- internals ----

  #strokes(key: string): readonly Stroke[] {
    const c = this.#project.canvases[key];
    if (!c) throw new RangeError(`Unknown canvas: ${key}`);
    return c.strokes;
  }

  #setStrokes(key: string, strokes: Stroke[]): void {
    const c = this.#project.canvases[key]!;
    this.#project = {
      ...this.#project,
      metadata: { ...this.#project.metadata, updatedAt: new Date(this.#now()).toISOString() },
      canvases: { ...this.#project.canvases, [key]: { ...c, strokes } },
    };
  }

  #applyState(key: string, id: number, state: RebuildState): void {
    const strokes = this.#strokes(key);
    const next = updateOptionsById(strokes, id, state.options).map((s) =>
      s.id === id ? { ...s, preset: state.preset, cachedOutline: state.cachedOutline } : s,
    );
    this.#setStrokes(key, next);
  }

  #setVisible(key: string, id: number, visible: boolean): void {
    this.#setStrokes(
      key,
      this.#strokes(key).map((s) => (s.id === id ? { ...s, visible } : s)),
    );
  }

  #move(key: string, id: number, toIndex: number): void {
    const strokes = this.#strokes(key);
    const from = strokes.findIndex((s) => s.id === id);
    const removed = removeAt(from, strokes);
    if (!removed) return;
    this.#setStrokes(key, insertAt(toIndex, removed[0], removed[1]));
  }

  #remove(key: string, id: number): void {
    const strokes = this.#strokes(key);
    const removed = removeAt(
      strokes.findIndex((s) => s.id === id),
      strokes,
    );
    if (removed) this.#setStrokes(key, removed[1]);
  }

  #apply(a: Action, dir: 'undo' | 'redo'): void {
    switch (a.kind) {
      case 'add':
        if (dir === 'undo') this.#remove(a.key, a.stroke.id);
        else this.#setStrokes(a.key, insertAt(a.index, a.stroke, this.#strokes(a.key)));
        break;
      case 'delete':
        // Undo は元の書き順位置へ挿入して完全復元する (Lean 定理8)
        if (dir === 'undo') this.#setStrokes(a.key, insertAt(a.index, a.stroke, this.#strokes(a.key)));
        else this.#remove(a.key, a.stroke.id);
        break;
      case 'update':
        this.#applyState(a.key, a.id, dir === 'undo' ? a.before : a.after);
        break;
      case 'move':
        this.#move(a.key, a.id, dir === 'undo' ? a.from : a.to);
        break;
      case 'visible':
        this.#setVisible(a.key, a.id, dir === 'undo' ? a.before : a.after);
        break;
    }
  }

  #commit(a: Action, reason: string): void {
    this.#undo.push(a);
    if (this.#undo.length > this.#maxHistory) this.#undo.shift();
    this.#redo = [];
    this.#notify(reason);
  }

  #notify(reason: string): void {
    for (const l of this.#listeners) l(this.#project, reason);
  }
}
