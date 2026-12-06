import {
  DYNAMICS_RANGES,
  MAX_WIDTH_PX,
  MIN_WIDTH_PX,
  clamp,
  resolveDynamics,
  sanitizeSmoothing,
  type DynamicsParams,
  type PenModel,
  type RawPoint,
} from '@rhizochroma/core';
import { buildFontBuffer, canvasToSvg } from '@rhizochroma/exporter';
import {
  Autosaver,
  NOTDEF_KEY,
  ProjectStore,
  builtinPresets,
  createProject,
  customPresets,
  deletePresetById,
  glyphKey,
  loadPresetLibrary,
  mergeImportedPresets,
  overwritePreset,
  parseGlyphKey,
  parseProject,
  presetToStrokeOptions,
  savePresetAs,
  savePresetLibrary,
  serializeProject,
  splitScalars,
  uniqueScalars,
  type AutosaveBackend,
  type Canvas,
  type KeyValueStorage,
  type PenPreset,
  type Project,
  type SavePresetResult,
  type Stroke,
} from '@rhizochroma/format';
import { loadPrefs, savePrefs, type Prefs } from './prefs';

/** 作業中のペン。標準/保存済みプリセットから作る「作業コピー」で、太さ・手ブレ補正・詳細係数を一時的に上書きできる。 */
export interface PenState {
  presetId: number;
  model: PenModel;
  baseWidth: number;
  smoothing: number;
  dynamics: DynamicsParams;
}

export interface GlyphEntry {
  key: string;
  codePoint: number | null;
  label: string;
  strokeCount: number;
}

export type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export interface ControllerDeps {
  store?: ProjectStore;
  presetStorage: KeyValueStorage;
  prefsStorage: KeyValueStorage;
  backend?: AutosaveBackend;
  autosaveMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
  now?: () => number;
}

export type Listener = (reason: string) => void;

function penFromPreset(p: PenPreset): PenState {
  return { presetId: p.id, model: p.model, baseWidth: p.baseWidth, smoothing: p.smoothing, dynamics: { ...p.dynamics } };
}

export class StudioController {
  #store: ProjectStore;
  #unsubStore: () => void = () => undefined;
  #library: PenPreset[];
  #pen: PenState;
  #prefs: Prefs;
  #key: string = NOTDEF_KEY;
  #hover: number | null = null;
  #selected: number | null = null;
  #saveState: SaveState = 'idle';
  #savedAt: number | null = null;
  #autosaver: Autosaver | null = null;
  readonly #listeners = new Set<Listener>();
  readonly #deps: ControllerDeps;
  readonly #now: () => number;

  constructor(deps: ControllerDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#store = deps.store ?? new ProjectStore(createProject(), { now: this.#now });
    this.#library = loadPresetLibrary(deps.presetStorage);
    this.#pen = penFromPreset(this.#library[0]!);
    this.#prefs = loadPrefs(deps.prefsStorage);
    if (deps.backend) {
      const backend = deps.backend;
      const tracked: AutosaveBackend = {
        load: () => backend.load(),
        save: async (text) => {
          this.#saveState = 'saving';
          this.#emit('save');
          try {
            await backend.save(text);
            this.#saveState = 'saved';
            this.#savedAt = this.#now();
          } catch (e) {
            this.#saveState = 'error';
            throw e;
          } finally {
            this.#emit('save');
          }
        },
      };
      this.#autosaver = new Autosaver(() => this.projectJson(), tracked, {
        debounceMs: deps.autosaveMs ?? 1200,
        ...(deps.setTimer ? { setTimer: deps.setTimer } : {}),
        ...(deps.clearTimer ? { clearTimer: deps.clearTimer } : {}),
      });
    }
    this.#attachStore();
    this.#key = this.#firstKey();
  }

  // ---- 状態の読み取り ----
  get store(): ProjectStore {
    return this.#store;
  }
  get project(): Project {
    return this.#store.project;
  }
  get currentKey(): string {
    return this.#key;
  }
  get currentCanvas(): Canvas {
    return this.#store.project.canvases[this.#key]!;
  }
  get library(): readonly PenPreset[] {
    return this.#library;
  }
  get pen(): Readonly<PenState> {
    return this.#pen;
  }
  get prefs(): Readonly<Prefs> {
    return this.#prefs;
  }
  get hoverStrokeId(): number | null {
    return this.#hover;
  }
  get selectedStrokeId(): number | null {
    return this.#selected;
  }
  get saveState(): SaveState {
    return this.#saveState;
  }
  get savedAt(): number | null {
    return this.#savedAt;
  }
  get currentPreset(): PenPreset {
    return this.#library.find((p) => p.id === this.#pen.presetId) ?? this.#library[0]!;
  }
  /** 作業コピーが、選択中のプリセットの値から変更されているか */
  get penDirty(): boolean {
    const p = this.currentPreset;
    return (
      p.baseWidth !== this.#pen.baseWidth ||
      p.smoothing !== this.#pen.smoothing ||
      JSON.stringify(p.dynamics) !== JSON.stringify(this.#pen.dynamics)
    );
  }

  glyphEntries(): GlyphEntry[] {
    return Object.entries(this.#store.project.canvases).map(([key, c]) => ({
      key,
      codePoint: c.unicode,
      label: c.label,
      strokeCount: c.strokes.length,
    }));
  }

  subscribe(l: Listener): () => void {
    this.#listeners.add(l);
    return () => this.#listeners.delete(l);
  }

  // ---- 文字 ----
  selectGlyph(key: string): boolean {
    if (!this.#store.project.canvases[key]) return false;
    this.#key = key;
    this.#hover = null;
    this.#selected = null;
    this.#emit('glyph');
    return true;
  }

  /** 入力文字列を、サロゲートペアを分裂させずに文字として追加する。最後に処理した文字を選択する。 */
  addGlyphs(text: string): { added: number[]; existing: number[]; invalid: string[] } {
    const { scalars, invalid } = splitScalars(text);
    const added: number[] = [];
    const existing: number[] = [];
    for (const cp of uniqueScalars(scalars)) {
      const exists = this.#store.project.canvases[glyphKey(cp)] !== undefined;
      this.#store.ensureGlyph(cp);
      (exists ? existing : added).push(cp);
    }
    const last = [...added, ...existing].pop();
    if (last !== undefined) this.selectGlyph(glyphKey(last));
    return { added, existing, invalid };
  }

  // ---- ペン ----
  selectPreset(id: number): boolean {
    const p = this.#library.find((x) => x.id === id);
    if (!p) return false;
    this.#pen = penFromPreset(p);
    this.#emit('pen');
    return true;
  }
  resetPen(): void {
    this.#pen = penFromPreset(this.currentPreset);
    this.#emit('pen');
  }
  setBaseWidth(v: number): void {
    this.#pen = { ...this.#pen, baseWidth: clamp(v, MIN_WIDTH_PX, MAX_WIDTH_PX) };
    this.#emit('pen');
  }
  setSmoothing(v: number): void {
    this.#pen = { ...this.#pen, smoothing: sanitizeSmoothing(v) };
    this.#emit('pen');
  }
  setDynamic(key: keyof DynamicsParams, v: number): void {
    const r = DYNAMICS_RANGES[key];
    this.#pen = { ...this.#pen, dynamics: { ...this.#pen.dynamics, [key]: clamp(v, r.min, r.max) } };
    this.#emit('pen');
  }

  #workingPreset(): PenPreset {
    const cur = this.currentPreset;
    return { ...cur, model: this.#pen.model, baseWidth: this.#pen.baseWidth, smoothing: this.#pen.smoothing, dynamics: resolveDynamics(this.#pen.model, this.#pen.dynamics) };
  }

  /** 今のペンで描くストロークの options (canvasPx は描く時点のキャンバス一辺の CSS px) */
  penOptions(canvasPx: number) {
    return presetToStrokeOptions(this.#workingPreset(), { canvasPx });
  }

  // ---- プリセットの保存・上書き・削除 (標準 4 種は保護) ----
  #persistLibrary(): void {
    savePresetLibrary(this.#deps.presetStorage, this.#library);
    this.#scheduleSave();
  }
  #applyResult(r: SavePresetResult): SavePresetResult {
    if (r.ok) {
      this.#library = r.library;
      this.#pen = penFromPreset(r.preset);
      this.#persistLibrary();
      this.#emit('presets');
    }
    return r;
  }
  savePresetAs(name: string): SavePresetResult {
    const w = this.#workingPreset();
    return this.#applyResult(
      savePresetAs(this.#library, { name, model: w.model, baseWidth: w.baseWidth, smoothing: w.smoothing, dynamics: w.dynamics }),
    );
  }
  overwriteCurrentPreset(name?: string): SavePresetResult {
    const w = this.#workingPreset();
    return this.#applyResult(
      overwritePreset(this.#library, w.id, {
        name: name ?? w.name,
        model: w.model,
        baseWidth: w.baseWidth,
        smoothing: w.smoothing,
        dynamics: w.dynamics,
      }),
    );
  }
  deleteCurrentPreset(): boolean {
    const cur = this.currentPreset;
    if (cur.isBuiltin) return false;
    this.#library = deletePresetById(this.#library, cur.id);
    this.#pen = penFromPreset(this.#library[0]!);
    this.#persistLibrary();
    this.#emit('presets');
    return true;
  }

  // ---- ストローク ----
  commitStroke(rawPoints: readonly RawPoint[], canvasPx: number): Stroke | null {
    if (rawPoints.length === 0) return null;
    const stroke = this.#store.addStroke(this.#key, {
      preset: this.currentPreset.name,
      options: this.penOptions(canvasPx),
      rawPoints,
    });
    this.#selected = stroke.id;
    this.#emit('stroke');
    return stroke;
  }
  undo(): boolean {
    const ok = this.#store.undo();
    if (ok) this.#validateSelection();
    return ok;
  }
  redo(): boolean {
    const ok = this.#store.redo();
    if (ok) this.#validateSelection();
    return ok;
  }
  deleteStroke(id: number): boolean {
    const ok = this.#store.deleteStroke(this.#key, id) !== null;
    if (ok) this.#validateSelection();
    return ok;
  }
  toggleVisible(id: number): boolean {
    const s = this.currentCanvas.strokes.find((x) => x.id === id);
    return s ? this.#store.setStrokeVisible(this.#key, id, !s.visible) : false;
  }
  /** 書き順を delta 画だけ前後に動かす (-1 = 1 つ前へ) */
  moveStroke(id: number, delta: number): boolean {
    const i = this.currentCanvas.strokes.findIndex((s) => s.id === id);
    return i < 0 ? false : this.#store.moveStroke(this.#key, id, i + delta);
  }
  /** 今のペンを、描いた時点のキャンバス寸法のまま既存の 1 画へ適用する (rawPoints から再構築・Undo 可) */
  applyPenToStroke(id: number): boolean {
    const s = this.currentCanvas.strokes.find((x) => x.id === id);
    if (!s) return false;
    return this.#store.updateStroke(this.#key, id, {
      preset: this.currentPreset.name,
      options: this.penOptions(s.options.canvasPx),
    });
  }
  selectStroke(id: number | null): void {
    if (this.#selected === id) return;
    this.#selected = id;
    this.#emit('selection');
  }
  setHoverStroke(id: number | null): void {
    if (this.#hover === id) return;
    this.#hover = id;
    this.#emit('hover');
  }

  // ---- 設定 ----
  setPrefs(patch: Partial<Prefs>): void {
    this.#prefs = { ...this.#prefs, ...patch };
    savePrefs(this.#deps.prefsStorage, this.#prefs);
    this.#emit('prefs');
  }

  // ---- 書き出し・読み込み ----
  projectJson(pretty = false): string {
    return serializeProject(this.#store.project, { presetLibrary: this.#library, pretty });
  }
  exportSvg(): { name: string; text: string } {
    const c = this.currentCanvas;
    const cp = c.unicode;
    return { name: `${cp === null ? 'notdef' : glyphKey(cp)}.svg`, text: canvasToSvg(c, { color: '#000000' }) };
  }
  exportOtf() {
    const built = buildFontBuffer(this.#store.project);
    return { name: 'rhizochroma.otf', buffer: built };
  }
  /** フォントに含まれる (ストロークのある) 文字のコードポイント */
  fontCodePoints(): number[] {
    const out: number[] = [];
    for (const [key, c] of Object.entries(this.#store.project.canvases)) {
      const cp = parseGlyphKey(key);
      if (cp !== null && c.strokes.some((s) => s.visible)) out.push(cp);
    }
    return out.sort((a, b) => a - b);
  }

  /** プロジェクト JSON を読み込む。成功すると履歴は空になり、同梱プリセットは手元のライブラリへ追加される。 */
  importProject(text: string): { ok: true; warnings: string[]; addedPresets: number } | { ok: false; errors: string[] } {
    const r = parseProject(text);
    if (!r.ok) return r;
    const merged = mergeImportedPresets(this.#library, r.value.penPresets ?? []);
    this.#library = merged.library;
    savePresetLibrary(this.#deps.presetStorage, this.#library);
    this.#replaceStore(new ProjectStore(r.value, { now: this.#now }));
    return { ok: true, warnings: r.warnings, addedPresets: merged.added.length };
  }
  /** 起動時の復元用 (自動保存の内容を読み込む)。 */
  restore(text: string): boolean {
    const r = parseProject(text);
    if (!r.ok) return false;
    const merged = mergeImportedPresets(this.#library, r.value.penPresets ?? []);
    this.#library = merged.library;
    this.#replaceStore(new ProjectStore(r.value, { now: this.#now }));
    this.#saveState = 'saved';
    return true;
  }
  newProject(): void {
    this.#replaceStore(new ProjectStore(createProject(), { now: this.#now }));
  }
  async flush(): Promise<void> {
    await this.#autosaver?.flush();
  }
  get hasCustomPresets(): boolean {
    return customPresets(this.#library).length > 0;
  }

  // ---- 内部 ----
  #firstKey(): string {
    const keys = Object.keys(this.#store.project.canvases);
    return keys.find((k) => k !== NOTDEF_KEY) ?? NOTDEF_KEY;
  }
  #replaceStore(store: ProjectStore): void {
    this.#unsubStore();
    this.#store = store;
    this.#attachStore();
    this.#key = this.#firstKey();
    this.#hover = null;
    this.#selected = null;
    this.#emit('project');
    this.#scheduleSave();
  }
  #attachStore(): void {
    this.#unsubStore = this.#store.subscribe((_p, reason) => {
      this.#validateSelection(false);
      this.#scheduleSave();
      this.#emit(`store:${reason}`);
    });
  }
  #validateSelection(emit = true): void {
    const ids = new Set(this.#store.project.canvases[this.#key]?.strokes.map((s) => s.id));
    if (this.#selected !== null && !ids.has(this.#selected)) this.#selected = null;
    if (this.#hover !== null && !ids.has(this.#hover)) this.#hover = null;
    if (emit) this.#emit('selection');
  }
  #scheduleSave(): void {
    if (!this.#autosaver) return;
    this.#saveState = 'pending';
    this.#autosaver.schedule();
  }
  #emit(reason: string): void {
    for (const l of this.#listeners) l(reason);
  }
}

export { builtinPresets };
