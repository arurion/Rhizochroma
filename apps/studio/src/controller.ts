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
  activeStrokes,
  activeVariant,
  liveVariants,
  trashedVariants,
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
  type Variant,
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
  /** 採用中の案の画数 */
  strokeCount: number;
  variantCount: number;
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
  /** 採用中の案 (描く先・書き出す対象) */
  get currentVariant(): Variant {
    return activeVariant(this.currentCanvas);
  }
  get currentStrokes(): Stroke[] {
    return activeStrokes(this.currentCanvas);
  }
  get currentVariants(): Variant[] {
    return liveVariants(this.currentCanvas);
  }
  get currentTrashedVariants(): Variant[] {
    return trashedVariants(this.currentCanvas);
  }
  /** 元に戻せるか。履歴が空でも、保存済みのストロークがあればフォールバック Undo できる (文字・案ごとに独立)。 */
  get canUndo(): boolean {
    return this.#store.canUndo(this.#key);
  }
  get canRedo(): boolean {
    return this.#store.canRedo(this.#key);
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

  #entry(key: string, c: Canvas): GlyphEntry {
    return { key, codePoint: c.unicode, label: c.label, strokeCount: activeStrokes(c).length, variantCount: liveVariants(c).length };
  }
  /** ゴミ箱に入っていない文字 */
  glyphEntries(): GlyphEntry[] {
    return Object.entries(this.#store.project.canvases)
      .filter(([, c]) => c.deletedAt === null)
      .map(([key, c]) => this.#entry(key, c));
  }
  /** ゴミ箱の文字 (新しくゴミ箱に入れた順) */
  trashedGlyphs(): GlyphEntry[] {
    return Object.entries(this.#store.project.canvases)
      .filter(([, c]) => c.deletedAt !== null)
      .sort((x, y) => (y[1].deletedAt ?? 0) - (x[1].deletedAt ?? 0))
      .map(([key, c]) => this.#entry(key, c));
  }

  subscribe(l: Listener): () => void {
    this.#listeners.add(l);
    return () => this.#listeners.delete(l);
  }

  // ---- 文字 ----
  selectGlyph(key: string): boolean {
    const c = this.#store.project.canvases[key];
    if (!c || c.deletedAt !== null) return false;
    this.#key = key;
    this.#hover = null;
    this.#selected = null;
    this.#emit('glyph');
    return true;
  }

  /**
   * 入力文字列を、サロゲートペアを分裂させずに文字として追加する。最後に処理した文字を選択する。
   * ゴミ箱にある文字は、削除前の内容ごと復元する。
   */
  addGlyphs(text: string): { added: number[]; existing: number[]; restored: number[]; invalid: string[] } {
    const { scalars, invalid } = splitScalars(text);
    const added: number[] = [];
    const existing: number[] = [];
    const restored: number[] = [];
    for (const cp of uniqueScalars(scalars)) {
      const c = this.#store.project.canvases[glyphKey(cp)];
      this.#store.ensureGlyph(cp);
      if (!c) added.push(cp);
      else if (c.deletedAt !== null) restored.push(cp);
      else existing.push(cp);
    }
    const last = [...added, ...restored, ...existing].pop();
    if (last !== undefined) this.selectGlyph(glyphKey(last));
    return { added, existing, restored, invalid };
  }

  // ---- 文字のゴミ箱 (2 段階削除) ----
  /** ゴミ箱へ移す (ストロークは消えない)。`.notdef` は不可。 */
  trashGlyph(key: string): boolean {
    return this.#store.softDeleteGlyph(key);
  }
  restoreGlyph(key: string): boolean {
    return this.#store.restoreGlyph(key);
  }
  /** 完全に削除する (元に戻せない)。確認は UI の責任。 */
  purgeGlyph(key: string): boolean {
    return this.#store.purgeGlyph(key);
  }

  // ---- 採用候補 (Variants) ----
  newVariant(): Variant {
    const v = this.#store.createVariant(this.#key);
    this.#validateSelection();
    return v;
  }
  duplicateVariant(vid: number = this.currentVariant.id): Variant {
    const v = this.#store.createVariant(this.#key, { duplicateFrom: vid });
    this.#validateSelection();
    return v;
  }
  setVariant(vid: number): boolean {
    const ok = this.#store.setActiveVariant(this.#key, vid);
    if (ok) this.#validateSelection();
    return ok;
  }
  renameVariant(vid: number, name: string): boolean {
    return this.#store.renameVariant(this.#key, vid, name);
  }
  trashVariant(vid: number): boolean {
    const ok = this.#store.softDeleteVariant(this.#key, vid);
    if (ok) this.#validateSelection();
    return ok;
  }
  restoreVariant(vid: number): boolean {
    return this.#store.restoreVariant(this.#key, vid);
  }
  purgeVariant(vid: number): boolean {
    return this.#store.purgeVariant(this.#key, vid);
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
    const ok = this.#store.undo(this.#key);
    if (ok) this.#validateSelection();
    return ok;
  }
  redo(): boolean {
    const ok = this.#store.redo(this.#key);
    if (ok) this.#validateSelection();
    return ok;
  }
  deleteStroke(id: number): boolean {
    const ok = this.#store.deleteStroke(this.#key, id) !== null;
    if (ok) this.#validateSelection();
    return ok;
  }
  toggleVisible(id: number): boolean {
    const s = this.currentStrokes.find((x) => x.id === id);
    return s ? this.#store.setStrokeVisible(this.#key, id, !s.visible) : false;
  }
  /** 書き順を delta 画だけ前後に動かす (-1 = 1 つ前へ) */
  moveStroke(id: number, delta: number): boolean {
    const i = this.currentStrokes.findIndex((s) => s.id === id);
    return i < 0 ? false : this.#store.moveStroke(this.#key, id, i + delta);
  }
  /** 今のペンを、描いた時点のキャンバス寸法のまま既存の 1 画へ適用する (rawPoints から再構築・Undo 可) */
  applyPenToStroke(id: number): boolean {
    const s = this.currentStrokes.find((x) => x.id === id);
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
  /** フォントに含まれる文字 (ゴミ箱でなく、採用中の案にストロークがある) のコードポイント */
  fontCodePoints(): number[] {
    const out: number[] = [];
    for (const [key, c] of Object.entries(this.#store.project.canvases)) {
      const cp = parseGlyphKey(key);
      if (cp !== null && c.deletedAt === null && activeStrokes(c).some((s) => s.visible)) out.push(cp);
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
    const live = Object.entries(this.#store.project.canvases).filter(([, c]) => c.deletedAt === null);
    return live.find(([k]) => k !== NOTDEF_KEY)?.[0] ?? NOTDEF_KEY;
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
      // 表示中の文字がゴミ箱に入った・完全に削除されたときは、有効な文字へ切り替えてから通知する
      const cur = this.#store.project.canvases[this.#key];
      if (!cur || cur.deletedAt !== null) this.#key = this.#firstKey();
      this.#validateSelection(false);
      this.#scheduleSave();
      this.#emit(`store:${reason}`);
    });
  }
  #validateSelection(emit = true): void {
    const cur = this.#store.project.canvases[this.#key];
    const ids = new Set((cur ? activeStrokes(cur) : []).map((s) => s.id));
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
