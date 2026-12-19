import {
  DYNAMICS_RANGES,
  MAX_WIDTH_PX,
  MIN_WIDTH_PX,
  clamp,
  bendRaw,
  hasPinnedWidths,
  morphWeightOptions,
  resolveDynamics,
  sanitizeSmoothing,
  trySketchEdit,
  type SketchFailure,
  translateRaw,
  type DynamicsParams,
  type PenModel,
  type RawPoint,
} from '@rhizochroma/core';
import { buildFont, canvasToSvg, resolveProjectFont, traceText, type ProjectFont, type TraceItem } from '@rhizochroma/exporter';
import {
  Autosaver,
  NOTDEF_KEY,
  addProject,
  createWorkspace,
  deleteProject as deleteProjectFromIndex,
  duplicateProject as duplicateProjectInIndex,
  renameProject as renameProjectInIndex,
  setActiveProject,
  touchProject,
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
  isLigaKey,
  isZeroWidthChar,
  MAX_LIGATURE_LENGTH,
  isVariationKey,
  parseVariationKey,
  variationSelectorFromNumber,
  variationSelectorKind,
  variationSelectorNumber,
  sanitizeFontSettings,
  type FontSettings,
  ligaKey,
  parseGlyphKey,
  parseGlyphInput,
  scalarsToString,
  parseLigaKey,
  parseHistory,
  parseProject,
  presetToStrokeOptions,
  savePresetAs,
  savePresetLibrary,
  serializeHistory,
  serializeProject,
  uniqueScalars,
  type AutosaveBackend,
  type Canvas,
  type KeyValueStorage,
  type PenPreset,
  type Project,
  type ProjectMeta,
  type WorkspaceBackend,
  type WorkspaceIndex,
  type SavePresetResult,
  type Stroke,
  type Variant,
} from '@rhizochroma/format';
import { loadPrefs, savePrefs, type Prefs } from './prefs';

/** 案の名前の最大文字数 (コードポイント) */
export const VARIANT_NAME_MAX = 40;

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
  /** 通常の文字 / 合字の専用グリフ (`liga:…`) / 異体字の専用グリフ (`vs:…`) / `.notdef` */
  kind: 'char' | 'liga' | 'variation' | 'notdef';
  label: string;
  /**
   * 行の左に大きく出す 1 文字 (`.glyph-char` は幅 32px の 1 文字用)。通常の文字 = その文字、異体字 = 基底の 1 文字、
   * `.notdef` = ∅、合字 = null (複数文字は入らないので、`main` 側に出す)
   */
  mark: string | null;
  /** 行の主表示 (`.row-main`): 通常の文字 = キー、合字 = `合字 · より`、異体字 = `異体字 · VS18`、`.notdef` = `.notdef (未定義)` */
  main: string;
  /** 採用中の案の画数 */
  strokeCount: number;
  variantCount: number;
}

export type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export interface ControllerDeps {
  store?: ProjectStore;
  presetStorage: KeyValueStorage;
  prefsStorage: KeyValueStorage;
  /** マルチプロジェクトの保存先 (IndexedDB)。省略すると保存しない (テスト・非対応環境) */
  workspace?: WorkspaceBackend;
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
  /** 部分修正の対象 (次に描いた線で一部を描き直す)。選択中のストロークと一致している間だけ有効 */
  #sketchTarget: number | null = null;
  /** 直前の部分修正が失敗した理由 (成功したら null) */
  #sketchFailure: SketchFailure | null = null;
  /** 形を整えるモードの対象 (点をドラッグで曲げる・線をドラッグで動かす)。選択中のストロークと一致している間だけ有効 */
  #pathEdit: number | null = null;
  /** 直前の矢印キーでの微調整 (連続した微調整を 1 回の Undo にまとめるため) */
  #nudge: { id: number; key: string; at: number; dx: number; dy: number; project: unknown } | null = null;
  #saveState: SaveState = 'idle';
  #savedAt: number | null = null;
  #autosaver: Autosaver | null = null;
  #ws: WorkspaceIndex | null = null;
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
    if (deps.workspace) {
      this.#ws = createWorkspace(this.#now());
      const wb = deps.workspace;
      // 保存先は「いま開いているプロジェクト」。getText と save は同じ tick で呼ばれるので、取り違えない。
      const tracked: AutosaveBackend = {
        load: () => wb.loadProject(this.#ws!.activeId),
        save: async (text) => {
          const id = this.#ws!.activeId;
          // 履歴は本文 (text) と同じ時点のものを取り出す (await の前。履歴は本文のハッシュで対応を確かめる)
          const historyText = serializeHistory(this.#store.exportHistory(), text);
          this.#saveState = 'saving';
          this.#emit('save');
          try {
            await wb.saveProject(id, text);
            try {
              await wb.saveHistory(id, historyText);
            } catch {
              /* 履歴は付随データ。保存できなくても本文の保存は成功として扱う (次回起動時は履歴なしのフォールバック Undo) */
            }
            this.#savedAt = this.#now();
            this.#ws = touchProject(this.#ws!, id, this.#savedAt);
            await wb.saveIndex(this.#ws);
            this.#saveState = 'saved';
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
  get hasWorkspace(): boolean {
    return this.#ws !== null;
  }
  get projects(): readonly ProjectMeta[] {
    return this.#ws?.projects ?? [];
  }
  get activeProjectId(): number | null {
    return this.#ws?.activeId ?? null;
  }
  get activeProject(): ProjectMeta | null {
    return this.#ws?.projects.find((p) => p.id === this.#ws!.activeId) ?? null;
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
    const kind = key === NOTDEF_KEY ? 'notdef' : isLigaKey(key) ? 'liga' : isVariationKey(key) ? 'variation' : 'char';
    const vs = parseVariationKey(key);
    const zw = c.unicode !== null && isZeroWidthChar(c.unicode);
    // ゼロ幅の文字は見えないので、点線の円 ◌ を目印にする (label は ZWJ のような名前)
    const mark = kind === 'notdef' ? '∅' : kind === 'liga' ? null : vs ? String.fromCodePoint(vs.base) : zw ? '◌' : (Array.from(c.label)[0] ?? null);
    const main =
      kind === 'notdef' ? '.notdef (未定義)' : kind === 'liga' ? `合字 · ${c.label}` : vs ? `異体字 · VS${variationSelectorNumber(vs.selector)}` : zw ? `${key} · ${c.label} (ゼロ幅)` : key;
    return { key, codePoint: c.unicode, kind, label: c.label, mark, main, strokeCount: activeStrokes(c).length, variantCount: liveVariants(c).length };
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
    this.#sketchTarget = null;
    this.#pathEdit = null;
    this.#emit('glyph');
    return true;
  }

  /**
   * 入力文字列を、サロゲートペアを分裂させずに文字として追加する。最後に処理した文字を選択する。
   * ゴミ箱にある文字は、削除前の内容ごと復元する。
   */
  addGlyphs(text: string): { added: number[]; existing: number[]; restored: number[]; invalid: string[] } {
    const { scalars, invalid } = parseGlyphInput(text);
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
  // ---- 合字 (OpenType liga) ----
  /** 合字の規則の一覧 (表示用)。置換先が専用グリフか既存の文字かも分かる。 */
  ligatureEntries(): { sequence: number[]; label: string; target: string; targetLabel: string; own: boolean; strokeCount: number; trashed: boolean }[] {
    const canvases = this.#store.project.canvases;
    return this.#store.ligatures.map((r) => {
      const c = canvases[r.target];
      const own = r.target === ligaKey(r.sequence);
      return {
        sequence: [...r.sequence],
        label: String.fromCodePoint(...r.sequence),
        target: r.target,
        targetLabel: own ? '専用グリフ' : (c?.label ?? r.target),
        own,
        strokeCount: c ? activeStrokes(c).length : 0,
        trashed: c ? c.deletedAt !== null : true,
      };
    });
  }
  /**
   * 合字を追加する。`text` は構成する文字 (2〜24 文字。ZWJ などのゼロ幅文字も可)、`targetText` は置換先の既存の文字 (1 文字。省略すると専用グリフ)。
   * 成功 (と、同じ構成文字が既にある場合) は、そのグリフを開く。
   */
  addLigature(text: string, targetText = ''): { ok: true; key: string; created: boolean } | { ok: false; reason: 'invalid' | 'bad-target' | 'exists'; key?: string } {
    const seq = parseGlyphInput(text.trim());
    if (seq.invalid.length > 0 || seq.scalars.length < 2 || seq.scalars.length > MAX_LIGATURE_LENGTH) return { ok: false, reason: 'invalid' };
    let targetCp: number | undefined;
    if (targetText.trim() !== '') {
      const t = parseGlyphInput(targetText.trim());
      if (t.invalid.length > 0 || t.scalars.length !== 1) return { ok: false, reason: 'bad-target' };
      targetCp = t.scalars[0];
    }
    const r = this.#store.addLigature(seq.scalars, targetCp);
    if (r.ok || r.reason === 'exists') this.selectGlyph(r.key);
    return r.ok ? r : r.reason === 'exists' ? { ok: false, reason: 'exists', key: r.key } : { ok: false, reason: 'invalid' };
  }
  /** 合字の規則を外す (専用グリフはゴミ箱へ。既存の文字への置換なら規則だけ)。 */
  removeLigature(sequence: readonly number[]): boolean {
    return this.#store.removeLigature(sequence);
  }
  /**
   * 下絵ガイド: いま開いているグリフが、合字の専用グリフ、または合字の置換先 (例: より → ゟ のゟ) なら、
   * 構成する各文字の描画 (採用中の案) を、スロットの並びで返す。無ければ null。
   */
  underlay(): { slot: number; count: number; label: string; strokes: Stroke[] }[] | null {
    const key = this.#key;
    const vs = parseVariationKey(key);
    // 異体字は基底文字の 1 スロット (横に縮めない)。合字は構成文字のスロット
    const rule = vs ? { sequence: [vs.base] } : parseLigaKey(key) ? { sequence: parseLigaKey(key)! } : this.#store.ligatures.find((r) => r.target === key);
    if (!rule) return null;
    const canvases = this.#store.project.canvases;
    // ZWJ などのゼロ幅文字は幅 0 なので、スロットを取らない (並べるのは、幅のある構成文字だけ)
    const visible = rule.sequence.filter((cp) => !isZeroWidthChar(cp));
    return visible.map((cp, slot) => {
      const c = canvases[glyphKey(cp)];
      return { slot, count: visible.length, label: String.fromCodePoint(cp), strokes: c && c.deletedAt === null ? activeStrokes(c).filter((s) => s.visible) : [] };
    });
  }

  // ---- 異体字 (Unicode 異体字シーケンス: SVS / IVS) ----
  /** 異体字の専用グリフの一覧 (ゴミ箱のものは除く) */
  variationEntries(): { key: string; base: number; selector: number; label: string; selectorLabel: string; kind: 'SVS' | 'IVS'; strokeCount: number }[] {
    const out: ReturnType<StudioController['variationEntries']> = [];
    for (const [key, c] of Object.entries(this.#store.project.canvases)) {
      const v = parseVariationKey(key);
      if (!v || c.deletedAt !== null) continue;
      const n = variationSelectorNumber(v.selector)!;
      out.push({ key, ...v, label: c.label, selectorLabel: `VS${n} (${glyphKey(v.selector)})`, kind: variationSelectorKind(v.selector) === 'svs' ? 'SVS' : 'IVS', strokeCount: activeStrokes(c).length });
    }
    return out.sort((a, b) => a.base - b.base || a.selector - b.selector);
  }
  /**
   * 異体字を追加する。`baseText` は基底の文字 1 つ (コードポイント表記も可)、`selectorText` は選択子:
   * VS 番号 (`17` / `VS17`、1〜256) か、コードポイント (`U+E0101` / `0xE0101`) か、選択子の文字そのもの。
   * 成功 (と、すでにある場合) は、その専用グリフを開く。
   */
  addVariation(baseText: string, selectorText: string): { ok: true; key: string; created: boolean } | { ok: false; reason: 'bad-base' | 'bad-selector' | 'invalid' | 'exists'; key?: string } {
    const b = parseGlyphInput(baseText.trim());
    if (b.invalid.length > 0 || b.scalars.length !== 1) return { ok: false, reason: 'bad-base' };
    const t = selectorText.trim();
    const num = /^(?:vs\s*)?(\d{1,3})$/i.exec(t);
    let selector: number | null = null;
    if (num) selector = variationSelectorFromNumber(Number(num[1]));
    else {
      const s = parseGlyphInput(t);
      if (s.invalid.length === 0 && s.scalars.length === 1 && variationSelectorKind(s.scalars[0]!) !== null) selector = s.scalars[0]!;
    }
    if (selector === null) return { ok: false, reason: 'bad-selector' };
    const r = this.#store.addVariation(b.scalars[0]!, selector);
    if (r.ok || r.reason === 'exists') this.selectGlyph(r.key);
    return r.ok ? r : r.reason === 'exists' ? { ok: false, reason: 'exists', key: r.key } : { ok: false, reason: 'invalid' };
  }
  /** 異体字の専用グリフをゴミ箱へ移す (描いた内容は残る)。 */
  removeVariation(base: number, selector: number): boolean {
    return this.#store.removeVariation(base, selector);
  }

  // ---- 送り幅 (advanceWidth) ----
  /**
   * 試し打ち: 入力 (コードポイント表記 U+3042 / 0x20BB7 / 範囲も可) を、いま書き出すフォントを読み戻して解析する。
   * 合字がどう置換されるか、フォントに無い文字が .notdef になるかが分かる。
   */
  trialText(input: string): { text: string; invalid: string[]; items: TraceItem[]; buffer: ArrayBuffer; warnings: string[] } {
    const { scalars, invalid } = parseGlyphInput(input);
    const text = scalarsToString(scalars);
    const exported = this.exportOtf();
    return { text, invalid, items: traceText(exported.buffer, text), buffer: exported.buffer, warnings: exported.warnings };
  }

  // ---- フォントの設定 (書き出すフォントの名前・メタデータ。作業用のプロジェクト名とは別) ----
  get fontSettings(): FontSettings {
    return this.#store.project.metadata.font ?? {};
  }
  setFontSettings(patch: Partial<Record<keyof FontSettings, string | number | undefined>>): boolean {
    return this.#store.setFontSettings(patch);
  }
  /**
   * 書き出されるフォントの名前とメタデータ (英語名・PostScript 名・ファイル名など)。
   * `draft` を渡すと、保存せずに、入力途中の値で試算する (設定画面の「書き出される名前」の表示用)。
   */
  resolveFont(draft: Partial<Record<keyof FontSettings, string | number | undefined>> = {}): ProjectFont {
    const project = this.#store.project;
    const font = { ...(project.metadata.font ?? {}), ...draft } as Record<string, unknown>;
    for (const k of Object.keys(font)) if (font[k] === undefined || font[k] === '') delete font[k];
    return resolveProjectFont({ ...project, metadata: { ...project.metadata, font: sanitizeFontSettings(font).value } });
  }

  /** いま開いている文字の送り幅 (EM 1000 基準) */
  get advanceWidth(): number {
    return this.currentCanvas.advanceWidth;
  }
  setAdvanceWidth(width: number): boolean {
    return this.#store.setAdvanceWidth(this.#key, width);
  }
  /**
   * 合字 (専用グリフ、または置換先) の送り幅の目安 = 構成文字それぞれの送り幅の合計 (未作成の文字は 1 em)。
   * 合字でなければ null。
   */
  suggestedAdvance(): number | null {
    const key = this.#key;
    const vs = parseVariationKey(key);
    const own = vs ? [vs.base] : parseLigaKey(key);
    const seq = own ?? this.#store.ligatures.find((r) => r.target === key)?.sequence;
    if (!seq) return null;
    const canvases = this.#store.project.canvases;
    // ゼロ幅の文字 (ZWJ など) は 0。それ以外は、その文字の送り幅 (未作成なら 1 em)
    return seq.reduce((sum, cp) => sum + (isZeroWidthChar(cp) ? 0 : (canvases[glyphKey(cp)]?.advanceWidth ?? 1000)), 0);
  }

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
  /**
   * いまの案から、太字 (bold) / 細字 (light) の案を自動生成して採用する。全ストロークの幅へ一括で ±weightStep [px] を足す
   * (rawPoints は変えない非破壊の変形。幅の下限 w_min > 0 は保たれる)。元の案は変わらない。
   */
  createWeightVariant(kind: 'bold' | 'light'): Variant {
    const step = this.#prefs.weightStep * (kind === 'bold' ? 1 : -1);
    const base = this.currentVariant;
    const label = kind === 'bold' ? '太字' : '細字';
    const v = this.#store.createVariant(this.#key, {
      duplicateFrom: base.id,
      name: `${base.name} ${label} (${kind === 'bold' ? '+' : '−'}${Math.abs(step)}px)`,
      mapOptions: (o) => morphWeightOptions(o, step),
    });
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
  /** 案の名前を変える (前後の空白は除く。空は拒否。長さは 40 文字まで: コードポイント単位でサロゲートペアを割らない)。Undo 履歴には載せない。 */
  renameVariant(vid: number, name: string): boolean {
    return this.#store.renameVariant(this.#key, vid, Array.from(name.trim()).slice(0, VARIANT_NAME_MAX).join(''));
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
  /** 直前の部分修正が失敗した理由 (トーストの文言に使う)。成功したら null。 */
  get sketchFailureReason(): SketchFailure | null {
    return this.#sketchFailure;
  }
  /** 部分修正を待っているストロークの ID (無ければ null)。選択を変えると解除される。 */
  get sketchTargetId(): number | null {
    return this.#sketchTarget !== null && this.#sketchTarget === this.#selected ? this.#sketchTarget : null;
  }
  /** 形を整えるモードの対象のストロークの ID (無ければ null)。選択を変えると解除される。 */
  get pathEditTargetId(): number | null {
    return this.#pathEdit !== null && this.#pathEdit === this.#selected ? this.#pathEdit : null;
  }
  /** 形を整えるモードの入／切。入るとそのストロークが選択され、部分修正の待ちは解除される。 */
  togglePathEdit(id: number): boolean {
    if (!this.currentStrokes.some((s) => s.id === id)) return false;
    if (this.pathEditTargetId === id) {
      this.#pathEdit = null;
    } else {
      this.#selected = id;
      this.#pathEdit = id;
      this.#sketchTarget = null;
    }
    this.#nudge = null;
    this.#emit('pathedit');
    return this.#pathEdit !== null;
  }
  /** ストローク全体を (dx, dy) [EM] だけ動かす。太さ・抜き・時刻は変えない。1 回の Undo で戻る。 */
  translateStroke(id: number, dx: number, dy: number): boolean {
    const s = this.currentStrokes.find((x) => x.id === id);
    if (!s || !Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return false;
    this.#nudge = null;
    return this.#store.updateStroke(this.#key, id, { rawPoints: translateRaw(s.rawPoints, dx, dy) });
  }
  /**
   * 矢印キーなどでの微調整。直前も同じ画の微調整で、そのあいだに他の変更が無く、`windowMs` 以内なら、
   * 1 回の Undo にまとめる (押すたびに履歴が増えない)。
   */
  nudgeStroke(id: number, dx: number, dy: number, now: number = Date.now(), windowMs = 800): boolean {
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return false;
    if (!this.currentStrokes.some((x) => x.id === id)) return false;
    const last = this.#nudge;
    let tx = dx;
    let ty = dy;
    if (last && last.id === id && last.key === this.#key && now - last.at <= windowMs && this.#store.project === last.project && this.#store.undo(this.#key)) {
      tx += last.dx;
      ty += last.dy;
    }
    const s = this.currentStrokes.find((x) => x.id === id);
    if (!s) return false;
    const ok = this.#store.updateStroke(this.#key, id, { rawPoints: translateRaw(s.rawPoints, tx, ty) });
    this.#nudge = ok ? { id, key: this.#key, at: now, dx: tx, dy: ty, project: this.#store.project } : null;
    return ok;
  }
  /** 中心線の頂点移動: `index` 番目の生入力点を (dx, dy) [EM] 動かし、前後の点は距離に応じて滑らかに追従させる。太さは編集前のまま。 */
  bendStroke(id: number, index: number, dx: number, dy: number): boolean {
    const s = this.currentStrokes.find((x) => x.id === id);
    if (!s) return false;
    const raw = bendRaw(s.rawPoints, s.options, index, dx, dy);
    if (!raw) return false;
    this.#nudge = null;
    return this.#store.updateStroke(this.#key, id, { rawPoints: raw });
  }
  /** 選択中のストロークを部分修正の対象にする (次に描いた 1 本で、その線の一部を描き直す)。もう一度呼ぶと解除する。 */
  toggleSketchEdit(id: number): boolean {
    if (!this.currentStrokes.some((s) => s.id === id)) return false;
    if (this.sketchTargetId === id) {
      this.#sketchTarget = null;
    } else {
      this.#selected = id;
      this.#sketchTarget = id;
      this.#pathEdit = null;
    }
    this.#emit('sketch');
    return this.#sketchTarget !== null;
  }
  /**
   * 描いた線を、部分修正の対象 (あれば) への修正として適用する。1 回だけ有効 (成功しても失敗しても解除する)。
   * 修正できない線 (短すぎる・始点と終点が同じ位置に対応する) は何も変えず、'sketchFailed' を通知する。
   */
  #commitSketch(rawPoints: readonly RawPoint[]): Stroke | null {
    const id = this.#sketchTarget!;
    this.#sketchTarget = null;
    const target = this.currentStrokes.find((s) => s.id === id);
    const r = target ? trySketchEdit(target.rawPoints, target.options, rawPoints) : null;
    if (!target || !r || !r.ok || !this.#store.updateStroke(this.#key, id, { rawPoints: r.rawPoints })) {
      this.#sketchFailure = r && !r.ok ? r.reason : 'too-few';
      this.#emit('sketch');
      this.#emit('sketchFailed');
      return null;
    }
    this.#sketchFailure = null;
    this.#selected = id;
    this.#emit('sketch');
    this.#emit('stroke');
    return this.currentStrokes.find((s) => s.id === id) ?? null;
  }
  commitStroke(rawPoints: readonly RawPoint[], canvasPx: number): Stroke | null {
    if (rawPoints.length === 0) return null;
    if (this.sketchTargetId !== null) return this.#commitSketch(rawPoints);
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
      // 部分修正などで固定された線幅は外す (新しいペンの強弱で計算し直す)
      ...(hasPinnedWidths(s.rawPoints) ? { rawPoints: s.rawPoints.map(({ w: _w, ...p }) => p) } : {}),
    });
  }
  selectStroke(id: number | null): void {
    if (this.#sketchTarget !== null && this.#sketchTarget !== id) this.#sketchTarget = null;
    if (this.#pathEdit !== null && this.#pathEdit !== id) this.#pathEdit = null;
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
    const { hinting, hintingPpem } = this.#prefs;
    const built = buildFont(this.#store.project, hinting ? { hinting: { ppem: hintingPpem } } : {});
    return {
      name: resolveProjectFont(this.#store.project).fileName,
      buffer: built.toArrayBuffer(),
      /** 書き出した合字の数 */
      ligatureCount: built.ligatures.length,
      /** 書き出した異体字の数 */
      variationCount: built.variations.length,
      /** 書き出せなかった合字の規則など (そのまま表示できる文言) */
      warnings: built.warnings.map((w) => w.message),
    };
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
    this.#replaceStore(new ProjectStore(r.value, { now: this.#now }), false);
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

  // ---- アプリ内マルチプロジェクト (ファイルを経由しない) ----

  /**
   * 起動時の初期化。索引を読み、無ければ初回起動として作る (単一プロジェクト時代の自動保存があれば、
   * それを最初のプロジェクトへ移行する)。アクティブなプロジェクトの内容を復元する。
   */
  async init(): Promise<void> {
    const wb = this.#deps.workspace;
    if (!wb) return;
    let ws: WorkspaceIndex | null = null;
    try {
      ws = await wb.loadIndex();
    } catch {
      ws = null;
    }
    if (!ws) {
      ws = createWorkspace(this.#now());
      try {
        const legacy = await wb.loadLegacyAutosave();
        if (legacy) await wb.saveProject(ws.activeId, legacy);
        await wb.saveIndex(ws);
      } catch {
        /* 保存できなくても、メモリ上の新しいプロジェクトで続ける */
      }
    }
    this.#ws = ws;
    let text: string | null = null;
    try {
      text = await wb.loadProject(ws.activeId);
    } catch {
      text = null;
    }
    await this.#open(ws.activeId, text);
  }

  /** 指定プロジェクトの本文 (JSON) を、アクティブとして開く。壊れて読めなければ空のプロジェクトにする。 */
  async #open(id: number, text: string | null): Promise<void> {
    const meta = this.#ws!.projects.find((p) => p.id === id)!;
    const parsed = text ? parseProject(text) : null;
    const base = parsed && parsed.ok ? parsed.value : createProject({ title: meta.name, now: new Date(this.#now()).toISOString() });
    const merged = mergeImportedPresets(this.#library, base.penPresets ?? []);
    this.#library = merged.library;
    savePresetLibrary(this.#deps.presetStorage, this.#library);
    // 索引の名前を正とする (名前変更はフォントのファミリー名にも反映される)
    const project: Project = { ...base, metadata: { ...base.metadata, title: meta.name } };
    const ok = parsed !== null && parsed.ok;
    const store = new ProjectStore(project, { now: this.#now });
    if (ok && text) await this.#restoreHistory(store, id, text, base);
    this.#replaceStore(store, !ok);
    if (ok) this.#saveState = 'saved';
  }

  /** 保存してあった Undo/Redo 履歴を、本文 (text) と対応が確かめられたときだけ、ストアへ戻す。 */
  async #restoreHistory(store: ProjectStore, id: number, text: string, project: Project): Promise<void> {
    try {
      const saved = await this.#deps.workspace!.loadHistory(id);
      if (!saved) return;
      const entries = parseHistory(saved, text, project);
      if (entries) store.importHistory(entries);
    } catch {
      /* 読めない履歴は使わない (保存済みの画を取り消せるフォールバック Undo が働く) */
    }
  }

  async #persistIndex(): Promise<void> {
    try {
      await this.#deps.workspace!.saveIndex(this.#ws!);
    } catch {
      this.#saveState = 'error';
    }
    this.#emit('workspace');
  }

  /** 新しい空のプロジェクトを作って開く。 */
  async createProject(name = ''): Promise<ProjectMeta | null> {
    const wb = this.#deps.workspace;
    if (!wb || !this.#ws) return null;
    await this.flush();
    const { ws, meta } = addProject(this.#ws, name, this.#now());
    this.#ws = ws;
    await wb.saveProject(meta.id, serializeProject(createProject({ title: meta.name, now: new Date(this.#now()).toISOString() })));
    return (await this.switchProject(meta.id, true)) ? meta : null;
  }

  /** 別のプロジェクトへ切り替える。切り替える前に、いまのプロジェクトを確実に保存する。 */
  async switchProject(id: number, force = false): Promise<boolean> {
    const wb = this.#deps.workspace;
    if (!wb || !this.#ws) return false;
    if (!force && id === this.#ws.activeId) return false;
    const next = setActiveProject(this.#ws, id);
    if (!next) return false;
    await this.flush();
    let text: string | null = null;
    try {
      text = await wb.loadProject(id);
    } catch {
      text = null;
    }
    this.#ws = next;
    await this.#open(id, text);
    await this.#persistIndex();
    return true;
  }

  async renameProject(id: number, name: string): Promise<boolean> {
    if (!this.#ws) return false;
    const next = renameProjectInIndex(this.#ws, id, name);
    if (!next) return false;
    this.#ws = next;
    if (id === next.activeId) this.#store.setTitle(next.projects.find((p) => p.id === id)!.name);
    await this.#persistIndex();
    return true;
  }

  /** プロジェクトを複製する (開いているものは、保存前の最新の状態を複製)。複製は開かない。 */
  async duplicateProject(id: number): Promise<ProjectMeta | null> {
    const wb = this.#deps.workspace;
    if (!wb || !this.#ws) return null;
    await this.flush();
    const r = duplicateProjectInIndex(this.#ws, id, this.#now());
    if (!r) return null;
    const srcText = id === this.#ws.activeId ? this.projectJson() : await wb.loadProject(id);
    const parsed = srcText ? parseProject(srcText) : null;
    const base = parsed && parsed.ok ? parsed.value : createProject({ title: r.meta.name });
    await wb.saveProject(r.meta.id, serializeProject({ ...base, metadata: { ...base.metadata, title: r.meta.name } }));
    this.#ws = r.ws;
    await this.#persistIndex();
    return r.meta;
  }

  /**
   * プロジェクトを削除する。開いているものや最後の 1 件を消しても、代わりのプロジェクトへ切り替えて、
   * 常に有効なプロジェクトが開いている状態を保つ (Lean 定理24)。
   */
  async deleteProject(id: number): Promise<boolean> {
    const wb = this.#deps.workspace;
    if (!wb || !this.#ws) return false;
    await this.flush();
    const wasActive = id === this.#ws.activeId;
    const r = deleteProjectFromIndex(this.#ws, id, this.#now());
    if (!r.removed) return false;
    try {
      await wb.deleteProject(id);
      if (r.fallback) {
        await wb.saveProject(r.fallback.id, serializeProject(createProject({ title: r.fallback.name, now: new Date(this.#now()).toISOString() })));
      }
    } catch {
      /* 本文の削除に失敗しても、索引から外れていれば、画面上は有効な状態を保てる */
    }
    this.#ws = r.ws;
    if (wasActive) {
      let text: string | null = null;
      try {
        text = await wb.loadProject(r.ws.activeId);
      } catch {
        text = null;
      }
      await this.#open(r.ws.activeId, text);
    }
    await this.#persistIndex();
    return true;
  }

  /** プロジェクトファイル (JSON) を、**新しいプロジェクトとして**取り込んで開く (いまのプロジェクトは置き換えない)。 */
  async importAsNewProject(text: string): Promise<{ ok: true; warnings: string[]; meta: ProjectMeta } | { ok: false; errors: string[] }> {
    const wb = this.#deps.workspace;
    const r = parseProject(text);
    if (!r.ok) return r;
    if (!wb || !this.#ws) {
      const legacy = this.importProject(text);
      return legacy.ok ? { ok: true, warnings: legacy.warnings, meta: { id: 0, name: r.value.metadata.title, createdAt: 0, updatedAt: 0 } } : legacy;
    }
    await this.flush();
    const { ws, meta } = addProject(this.#ws, r.value.metadata.title, this.#now());
    this.#ws = ws;
    await wb.saveProject(meta.id, serializeProject({ ...r.value, metadata: { ...r.value.metadata, title: meta.name } }));
    await this.switchProject(meta.id, true);
    return { ok: true, warnings: r.warnings, meta };
  }

  // ---- 内部 ----
  #firstKey(): string {
    const live = Object.entries(this.#store.project.canvases).filter(([, c]) => c.deletedAt === null);
    return live.find(([k]) => k !== NOTDEF_KEY)?.[0] ?? NOTDEF_KEY;
  }
  #replaceStore(store: ProjectStore, save = true): void {
    this.#unsubStore();
    this.#store = store;
    this.#attachStore();
    this.#key = this.#firstKey();
    this.#hover = null;
    this.#selected = null;
    this.#emit('project');
    if (save) this.#scheduleSave();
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
    if (this.#selected === null) {
      this.#sketchTarget = null;
      this.#pathEdit = null;
    }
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
