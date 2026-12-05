import {
  BUILTIN_DEFAULTS,
  DEFAULT_CANVAS_PX,
  DEFAULT_MIN_DIST_PX,
  DEFAULT_SIMPLIFY_TOLERANCE,
  MAX_WIDTH_PX,
  MIN_WIDTH_PX,
  MODEL_MODE,
  PRESET_NAMES,
  clamp,
  isPenModel,
  resolveDynamics,
  sanitizeSmoothing,
  sanitizeStrokeOptions,
  type DynamicsParams,
  type PenModel,
  type PresetName,
  type StrokeOptions,
} from '@rhizochroma/core';

/**
 * ペンプリセット (SPEC §3.4)。標準 4 種 (isBuiltin) は削除・上書き不可。
 * ユーザーは詳細パラメータを編集して、名前を付けた「カスタムペンプリセット」として保存できる。
 * Lean `PenPreset` (SPEC §6 定理11〜16) に対応。
 */
export interface PenPreset {
  id: number;
  isBuiltin: boolean;
  name: string;
  /** ダイナミクスの計算モデル (標準プリセット名と同じ 4 種のどれか) */
  model: PenModel;
  /** 太さ [px] */
  baseWidth: number;
  smoothing: number;
  /** 詳細係数 (全項目)。使う項目は core の MODEL_PARAM_KEYS 参照 */
  dynamics: DynamicsParams;
}

/** プロジェクト・LocalStorage に保存する形 (カスタムのみ保存するので isBuiltin は持たない)。 */
export type StoredPenPreset = Omit<PenPreset, 'isBuiltin'>;

export interface PresetDraft {
  name: string;
  model: PenModel;
  baseWidth: number;
  smoothing: number;
  dynamics?: Partial<DynamicsParams>;
}

/** sanitizeDraft の結果。dynamics は全項目が確定している。 */
export type CleanPresetDraft = Omit<PresetDraft, 'dynamics'> & { dynamics: DynamicsParams };

/** ライブラリ = 標準 4 種が先頭に必ず並ぶ配列。 */
export type PenPresetLibrary = readonly PenPreset[];

export const BUILTIN_PRESET_IDS: Readonly<Record<PresetName, number>> = {
  Velvet: 1,
  Rococo: 2,
  Meteor: 3,
  Cobalt: 4,
};
export const FIRST_CUSTOM_ID = 1000;
export const MAX_PRESET_NAME_LENGTH = 40;

export function builtinPresets(): PenPreset[] {
  return PRESET_NAMES.map((name) => ({
    id: BUILTIN_PRESET_IDS[name],
    isBuiltin: true,
    name,
    model: name,
    baseWidth: BUILTIN_DEFAULTS[name].baseWidth,
    smoothing: BUILTIN_DEFAULTS[name].smoothing,
    dynamics: { ...BUILTIN_DEFAULTS[name].dynamics },
  }));
}

export function toStoredPreset(p: PenPreset): StoredPenPreset {
  return {
    id: p.id,
    name: p.name,
    model: p.model,
    baseWidth: p.baseWidth,
    smoothing: p.smoothing,
    dynamics: { ...p.dynamics },
  };
}

/** Lean: presetUniqueIds */
export function presetUniqueIds(lib: PenPresetLibrary): boolean {
  return new Set(lib.map((p) => p.id)).size === lib.length;
}

/** Lean: deletePresetById (定理11/12)。標準プリセットは ID が一致しても削除されない。 */
export function deletePresetById(lib: PenPresetLibrary, targetId: number): PenPreset[] {
  return lib.filter((p) => !(p.id === targetId && !p.isBuiltin));
}

/**
 * Lean: upsertCustomPreset (定理13/14)。
 * 同じ ID が標準プリセットなら何もしない。カスタムなら同じ位置で置換。なければ末尾に追加。
 * 追加・置換されるものは常に isBuiltin = false。
 */
export function upsertCustomPreset(lib: PenPresetLibrary, newP: PenPreset): PenPreset[] {
  const custom: PenPreset = { ...newP, isBuiltin: false };
  const i = lib.findIndex((p) => p.id === newP.id);
  if (i < 0) return [...lib, custom];
  if (lib[i]!.isBuiltin) return [...lib];
  return [...lib.slice(0, i), custom, ...lib.slice(i + 1)];
}

export function customPresets(lib: PenPresetLibrary): PenPreset[] {
  return lib.filter((p) => !p.isBuiltin);
}

export function findPreset(lib: PenPresetLibrary, id: number): PenPreset | undefined {
  return lib.find((p) => p.id === id);
}

const nameKey = (name: string): string => name.normalize('NFC').trim().toLowerCase();

export function findPresetByName(lib: PenPresetLibrary, name: string): PenPreset | undefined {
  const k = nameKey(name);
  return lib.find((p) => nameKey(p.name) === k);
}

export function nextCustomPresetId(lib: PenPresetLibrary): number {
  return Math.max(FIRST_CUSTOM_ID - 1, ...lib.map((p) => p.id)) + 1;
}

export type PresetNameError = 'empty-name' | 'name-too-long' | 'name-taken-builtin' | 'name-taken';

export function validatePresetName(
  name: string,
  lib: PenPresetLibrary,
  exceptId?: number,
): { ok: true; name: string } | { ok: false; reason: PresetNameError } {
  const trimmed = name.normalize('NFC').trim();
  if (trimmed === '') return { ok: false, reason: 'empty-name' };
  if (Array.from(trimmed).length > MAX_PRESET_NAME_LENGTH) return { ok: false, reason: 'name-too-long' };
  const k = nameKey(trimmed);
  for (const p of lib) {
    if (p.id === exceptId) continue;
    if (nameKey(p.name) === k) return { ok: false, reason: p.isBuiltin ? 'name-taken-builtin' : 'name-taken' };
  }
  return { ok: true, name: trimmed };
}

/** 任意の値を、安全なプリセット下書きへ。モデルが不正・名前が空なら null。 */
export function sanitizeDraft(input: unknown): CleanPresetDraft | null {
  if (typeof input !== 'object' || input === null) return null;
  const o = input as Record<string, unknown>;
  if (typeof o.name !== 'string' || !isPenModel(o.model)) return null;
  const name = o.name.normalize('NFC').trim();
  if (name === '') return null;
  const model = o.model;
  const d = BUILTIN_DEFAULTS[model];
  const bw = o.baseWidth;
  const sm = o.smoothing;
  const dyn = typeof o.dynamics === 'object' && o.dynamics !== null ? (o.dynamics as Partial<DynamicsParams>) : undefined;
  return {
    name: Array.from(name).slice(0, MAX_PRESET_NAME_LENGTH).join(''),
    model,
    baseWidth: typeof bw === 'number' && Number.isFinite(bw) ? clamp(bw, MIN_WIDTH_PX, MAX_WIDTH_PX) : d.baseWidth,
    smoothing: typeof sm === 'number' ? sanitizeSmoothing(sm) : d.smoothing,
    dynamics: resolveDynamics(model, dyn),
  };
}

export type SavePresetResult =
  | { ok: true; library: PenPreset[]; preset: PenPreset }
  | { ok: false; reason: PresetNameError | 'invalid-draft' | 'not-found' | 'builtin-protected' };

/** 「名前を付けて保存」。同名 (標準・既存カスタム) があれば失敗する。上書きは overwritePreset。 */
export function savePresetAs(lib: PenPresetLibrary, draft: PresetDraft): SavePresetResult {
  const nm = validatePresetName(String(draft.name ?? ''), lib);
  if (!nm.ok) return { ok: false, reason: nm.reason };
  const clean = sanitizeDraft({ ...draft, name: nm.name });
  if (!clean) return { ok: false, reason: 'invalid-draft' };
  const preset: PenPreset = {
    id: nextCustomPresetId(lib),
    isBuiltin: false,
    ...clean,
    name: nm.name,
    dynamics: resolveDynamics(clean.model, clean.dynamics),
  };
  return { ok: true, library: upsertCustomPreset(lib, preset), preset };
}

/** 保存済みカスタムプリセットの上書き (名前の変更も可)。標準プリセットは拒否する。 */
export function overwritePreset(lib: PenPresetLibrary, id: number, draft: PresetDraft): SavePresetResult {
  const target = findPreset(lib, id);
  if (!target) return { ok: false, reason: 'not-found' };
  if (target.isBuiltin) return { ok: false, reason: 'builtin-protected' };
  const nm = validatePresetName(String(draft.name ?? ''), lib, id);
  if (!nm.ok) return { ok: false, reason: nm.reason };
  const clean = sanitizeDraft({ ...draft, name: nm.name });
  if (!clean) return { ok: false, reason: 'invalid-draft' };
  const preset: PenPreset = {
    id,
    isBuiltin: false,
    ...clean,
    name: nm.name,
    dynamics: resolveDynamics(clean.model, clean.dynamics),
  };
  return { ok: true, library: upsertCustomPreset(lib, preset), preset };
}

function uniqueName(name: string, lib: PenPresetLibrary): string {
  if (!findPresetByName(lib, name)) return name;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const base = Array.from(name).slice(0, MAX_PRESET_NAME_LENGTH - suffix.length).join('');
    const candidate = `${base}${suffix}`;
    if (!findPresetByName(lib, candidate)) return candidate;
  }
}

function usableId(raw: unknown, lib: PenPresetLibrary): number | null {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= FIRST_CUSTOM_ID && !lib.some((p) => p.id === raw)
    ? raw
    : null;
}

/**
 * 保存データから読み込んだ配列を、有効なライブラリへ正規化する。
 * 標準 4 種を必ず先頭に置き (保存データ側の同名・同 ID は無視)、壊れた項目は捨て、
 * ID 衝突は振り直し、名前の重複は「名前 (2)」にする。
 */
export function normalizeLibrary(input: unknown): PenPreset[] {
  const lib = builtinPresets();
  if (!Array.isArray(input)) return lib;
  for (const item of input) {
    const draft = sanitizeDraft(item);
    if (!draft) continue;
    const id = usableId((item as { id?: unknown }).id, lib) ?? nextCustomPresetId(lib);
    lib.push({ id, isBuiltin: false, ...draft, name: uniqueName(draft.name, lib) });
  }
  return lib;
}

function paramsKey(d: PresetDraft): string {
  return JSON.stringify([d.model, d.baseWidth, d.smoothing, resolveDynamics(d.model, d.dynamics)]);
}

/** 既存の名前が、取り込む名前そのもの、または衝突回避で付いた「名前 (n)」か。 */
function sameOrRenamed(existing: string, incoming: string): boolean {
  const e = nameKey(existing);
  const i = nameKey(incoming);
  if (e === i) return true;
  const m = /^(.*) \(\d+\)$/u.exec(e);
  return m !== null && m[1] === i;
}

/**
 * プロジェクトファイルなどから取り込んだプリセットを、手元のライブラリへ追加する。
 * 同じ内容 (名前・モデル・係数) が既にあれば追加しない。ID が使用済みなら振り直し、
 * 名前が重複するなら「名前 (2)」にする。標準プリセットには一切触れない。
 */
export function mergeImportedPresets(
  lib: PenPresetLibrary,
  imported: unknown,
): { library: PenPreset[]; added: PenPreset[] } {
  let library: PenPreset[] = [...lib];
  const added: PenPreset[] = [];
  if (!Array.isArray(imported)) return { library, added };
  for (const item of imported) {
    const draft = sanitizeDraft(item);
    if (!draft) continue;
    const key = paramsKey(draft);
    if (customPresets(library).some((c) => paramsKey(c) === key && sameOrRenamed(c.name, draft.name))) continue;
    const id = usableId((item as { id?: unknown }).id, library) ?? nextCustomPresetId(library);
    const preset: PenPreset = { id, isBuiltin: false, ...draft, name: uniqueName(draft.name, library) };
    library = upsertCustomPreset(library, preset);
    added.push(preset);
  }
  return { library, added };
}

export interface PresetStrokeContext {
  /** 描く時点のキャンバス一辺の CSS px */
  canvasPx: number;
  minDist?: number;
  simplifyTolerance?: number;
  pressureSensitivity?: number;
}

/**
 * プリセット (+ 作業パネルの「太さ」「手ブレ補正」による上書き) から、ストロークに保存する
 * 自己完結した StrokeOptions を作る。保存後にプリセットを編集・削除しても過去のストロークは変わらない。
 */
export function presetToStrokeOptions(
  preset: PenPreset,
  ctx: PresetStrokeContext,
  overrides: { baseWidth?: number; smoothing?: number } = {},
): StrokeOptions {
  const raw: StrokeOptions = {
    mode: MODEL_MODE[preset.model],
    model: preset.model,
    baseWidth: overrides.baseWidth ?? preset.baseWidth,
    smoothing: overrides.smoothing ?? preset.smoothing,
    minDist: ctx.minDist ?? DEFAULT_MIN_DIST_PX,
    canvasPx: ctx.canvasPx ?? DEFAULT_CANVAS_PX,
    simplifyTolerance: ctx.simplifyTolerance ?? DEFAULT_SIMPLIFY_TOLERANCE,
    dynamics: preset.dynamics,
  };
  if (ctx.pressureSensitivity !== undefined) raw.pressureSensitivity = ctx.pressureSensitivity;
  return sanitizeStrokeOptions(raw);
}
