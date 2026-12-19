import {
  DEFAULT_CANVAS_PX,
  DEFAULT_SIMPLIFY_TOLERANCE,
  isClosedOutline,
  isPenModel,
  sanitizeStrokeOptions,
  type DynamicsParams,
  type PathCommand,
  type RawPoint,
  type StrokeOptions,
} from '@rhizochroma/core';
import { customPresets, normalizeLibrary, toStoredPreset, type StoredPenPreset } from './presets';
import { sanitizeFontSettings, type FontSettings } from './fontSettings';
import { NOTDEF_KEY, glyphNameFor, isLigatureSequence, isZeroWidthChar, isValidCanvasKey, labelFor, ligaKey, ligatureGlyphName, ligatureLabel, parseGlyphKey, parseLigaKey, parseVariationKey, variationGlyphName, variationLabel } from './unicode';

/**
 * 1.4.0: 異体字 (Unicode 異体字シーケンス: SVS / IVS) の専用グリフのキー `vs:…` を追加。
 * 1.3.0: フォントの設定 (`metadata.font`) を追加。1.2.0: リガチャー (`Project.ligatures`、専用グリフのキー `liga:…`) を追加。
 * 1.0 / 1.1 / 1.2 は自動で移行される (内容はそのまま、版だけ繰り上がる)。
 */
export const FORMAT_VERSION = '1.4.0';

export type ProjectType = 'font' | 'illustration';

export interface Stroke {
  id: number;
  createdAt: number;
  visible: boolean;
  color: string;
  /** 描いたときに選んだプリセット名 (由来の表示用)。再現に必要な情報は options が自己完結で持つ。 */
  preset: string;
  options: StrokeOptions;
  /** 非破壊の源泉データ: EM スクエア論理座標 (0..1000) の生入力列 */
  rawPoints: RawPoint[];
  /** 表示高速化・書き出し用キャッシュ。options 変更時に rawPoints から再構築できる。 */
  cachedOutline?: PathCommand[];
}

/** 採用候補 (描画案)。1 つの文字に複数の案を持て、そのうち採用中の 1 つだけが書き出される。 */
export interface Variant {
  id: number;
  name: string;
  /** ゴミ箱に入れた時刻 (ms)。null = 有効。ストロークはゴミ箱でも消えない */
  deletedAt: number | null;
  /** 配列の並び順がそのまま書き順 (描画順) */
  strokes: Stroke[];
}

export interface Canvas {
  glyphName: string;
  /** Unicode スカラ値。`.notdef` は null */
  unicode: number | null;
  label: string;
  advanceWidth: number;
  feature?: string;
  /** 文字ごとゴミ箱に入れた時刻 (ms)。null = 有効。`.notdef` は常に null (削除不可) */
  deletedAt: number | null;
  /** 現在採用中の候補。常に、ゴミ箱に入っていない候補を指す */
  activeVariantId: number;
  variants: Variant[];
}

export interface ProjectMetadata {
  title: string;
  createdAt: string;
  updatedAt: string;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  /** 書き出すフォントの設定 (名前・メタデータ・ウェイトなど)。作業用のプロジェクト名 (title) とは別 */
  font?: FontSettings;
}

/**
 * 合字の規則 (OpenType `liga` / GSUB LookupType 4): `sequence` (構成文字のコードポイント) → `target` のグリフ。
 * target は、専用の合字グリフ (`liga:U+0066+U+0069`、キーは sequence から決まる) か、
 * 既存の Unicode グリフ (例: `U+309F` = ゟ。「より」→「ゟ」)。
 */
export interface LigatureRule {
  sequence: number[];
  target: string;
}

export interface Project {
  formatVersion: string;
  projectType: ProjectType;
  metadata: ProjectMetadata;
  /** 次に割り当てるストローク ID (プロジェクト全体で単調増加。Undo で ID が再利用されない) */
  nextStrokeId: number;
  /** 次に割り当てる候補 ID (プロジェクト全体で単調増加) */
  nextVariantId: number;
  /** 持ち運び用のカスタムペンプリセット (標準 4 種は含めない)。ストロークは options を自己完結で持つので描画には不要。 */
  penPresets?: StoredPenPreset[];
  /** 合字の規則 (無ければ空)。順序は意味を持たない (書き出し時に最長一致順へ並べ替える) */
  ligatures?: LigatureRule[];
  canvases: Record<string, Canvas>;
}

const emptyVariant = (id: number, n = 1): Variant => ({ id, name: `案${n}`, deletedAt: null, strokes: [] });

export function createNotdefCanvas(variantId = 1): Canvas {
  return {
    glyphName: '.notdef',
    unicode: null,
    label: '未定義 (.notdef)',
    advanceWidth: 1000,
    deletedAt: null,
    activeVariantId: variantId,
    variants: [emptyVariant(variantId)],
  };
}

export function createCanvasForCodePoint(cp: number, variantId = 1): Canvas {
  return {
    glyphName: glyphNameFor(cp),
    unicode: cp,
    label: labelFor(cp),
    advanceWidth: isZeroWidthChar(cp) ? 0 : 1000, // ZWJ など不可視のゼロ幅文字は 0
    deletedAt: null,
    activeVariantId: variantId,
    variants: [emptyVariant(variantId)],
  };
}

/** 合字の専用グリフのキャンバス (`liga:…`、unicode なし)。送り幅の既定は 1 em。 */
export function createLigatureCanvas(sequence: readonly number[], variantId = 1): Canvas {
  return {
    glyphName: ligatureGlyphName(sequence),
    unicode: null,
    label: ligatureLabel(sequence),
    advanceWidth: 1000,
    deletedAt: null,
    activeVariantId: variantId,
    variants: [emptyVariant(variantId)],
  };
}

/** 異体字 (基底文字 + 異体字選択子) の専用グリフのキャンバス (`vs:…`、unicode なし)。送り幅の既定は 1 em。 */
export function createVariationCanvas(base: number, selector: number, variantId = 1): Canvas {
  return {
    glyphName: variationGlyphName(base, selector),
    unicode: null,
    label: variationLabel(base, selector),
    advanceWidth: 1000,
    deletedAt: null,
    activeVariantId: variantId,
    variants: [emptyVariant(variantId)],
  };
}

/** 採用中の候補。壊れたデータでも、最初の有効な候補 → 最初の候補の順で必ず 1 つ返す。 */
export function activeVariant(canvas: Canvas): Variant {
  return (
    canvas.variants.find((v) => v.id === canvas.activeVariantId && v.deletedAt === null) ??
    canvas.variants.find((v) => v.deletedAt === null) ??
    canvas.variants[0]!
  );
}
export const activeStrokes = (canvas: Canvas): Stroke[] => activeVariant(canvas).strokes;
export const liveVariants = (canvas: Canvas): Variant[] => canvas.variants.filter((v) => v.deletedAt === null);
export const trashedVariants = (canvas: Canvas): Variant[] => canvas.variants.filter((v) => v.deletedAt !== null);
export const isGlyphTrashed = (canvas: Canvas): boolean => canvas.deletedAt !== null;

export function createProject(opts: { title?: string; projectType?: ProjectType; now?: string } = {}): Project {
  const now = opts.now ?? new Date().toISOString();
  return {
    formatVersion: FORMAT_VERSION,
    projectType: opts.projectType ?? 'font',
    metadata: {
      title: opts.title ?? 'Untitled Font',
      createdAt: now,
      updatedAt: now,
      unitsPerEm: 1000,
      ascender: 800,
      descender: -200,
    },
    nextStrokeId: 1,
    nextVariantId: 2,
    canvases: { [NOTDEF_KEY]: createNotdefCanvas() },
  };
}

export type ValidationResult<T> =
  | { ok: true; value: T; warnings: string[] }
  | { ok: false; errors: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function parseOptions(v: unknown, path: string, errors: string[]): StrokeOptions | null {
  if (!isObj(v)) {
    errors.push(`${path}: must be an object`);
    return null;
  }
  if (!isPenModel(v.model)) {
    errors.push(`${path}.model: must be one of Velvet | Rococo | Meteor | Cobalt`);
    return null;
  }
  let ok = true;
  for (const k of ['baseWidth', 'smoothing', 'minDist'] as const) {
    if (!isNum(v[k])) {
      errors.push(`${path}.${k}: must be a finite number`);
      ok = false;
    }
  }
  for (const k of ['canvasPx', 'simplifyTolerance', 'pressureSensitivity'] as const) {
    if (v[k] !== undefined && !isNum(v[k])) {
      errors.push(`${path}.${k}: must be a finite number when present`);
      ok = false;
    }
  }
  if (v.dynamics !== undefined && !isObj(v.dynamics)) {
    errors.push(`${path}.dynamics: must be an object when present`);
    ok = false;
  }
  if (!ok) return null;
  const raw = {
    model: v.model,
    baseWidth: v.baseWidth as number,
    smoothing: v.smoothing as number,
    minDist: v.minDist as number,
    canvasPx: (v.canvasPx as number | undefined) ?? DEFAULT_CANVAS_PX,
    simplifyTolerance: (v.simplifyTolerance as number | undefined) ?? DEFAULT_SIMPLIFY_TOLERANCE,
    dynamics: (v.dynamics ?? {}) as DynamicsParams,
    ...(v.pressureSensitivity !== undefined ? { pressureSensitivity: v.pressureSensitivity as number } : {}),
  };
  // mode はモデルから決まる (保存値が食い違っていても無視して整合させる)
  return sanitizeStrokeOptions({ mode: 'brush', ...raw });
}

function parseRawPoints(v: unknown, path: string, errors: string[]): RawPoint[] | null {
  if (!Array.isArray(v)) {
    errors.push(`${path}: must be an array`);
    return null;
  }
  const out: RawPoint[] = [];
  for (let i = 0; i < v.length; i++) {
    const p: unknown = v[i];
    if (!isObj(p) || !isNum(p.x) || !isNum(p.y) || !isNum(p.t) || (p.p !== undefined && !isNum(p.p)) || (p.w !== undefined && !isNum(p.w))) {
      errors.push(`${path}[${i}]: must be {x, y, t} (finite numbers) with optional p and w`);
      return null;
    }
    const pt: RawPoint = { x: p.x, y: p.y, t: p.t };
    if (p.p !== undefined) pt.p = p.p as number;
    if (p.w !== undefined) pt.w = p.w as number; // 固定された線幅 [px] (部分修正などのあと)
    out.push(pt);
  }
  return out;
}

function parseOutline(v: unknown): PathCommand[] | null {
  if (!Array.isArray(v)) return null;
  const out: PathCommand[] = [];
  for (const c of v as unknown[]) {
    if (!isObj(c)) return null;
    switch (c.type) {
      case 'M':
      case 'L':
        if (!isNum(c.x) || !isNum(c.y)) return null;
        out.push({ type: c.type, x: c.x, y: c.y });
        break;
      case 'C':
        if (![c.cp1x, c.cp1y, c.cp2x, c.cp2y, c.x, c.y].every(isNum)) return null;
        out.push({
          type: 'C',
          cp1x: c.cp1x as number,
          cp1y: c.cp1y as number,
          cp2x: c.cp2x as number,
          cp2y: c.cp2y as number,
          x: c.x as number,
          y: c.y as number,
        });
        break;
      case 'Z':
        out.push({ type: 'Z' });
        break;
      default:
        return null;
    }
  }
  return out;
}

/**
 * 1 本のストロークの検証と正規化 (プロジェクトの読み込みと、保存された Undo 履歴の読み込みで共有する)。
 * 構造の誤りは errors、補正できるもの (壊れた cachedOutline) は warnings。errors を増やしたときは null を返す。
 * ID の一意性はここでは調べない (呼び出し側の責務)。
 */
export function parseStroke(s: unknown, spath: string, errors: string[], warnings: string[]): Stroke | null {
  if (!isObj(s)) {
    errors.push(`${spath}: must be an object`);
    return null;
  }
  if (!isNum(s.id) || !Number.isInteger(s.id) || s.id < 1) {
    errors.push(`${spath}.id: must be a positive integer`);
    return null;
  }
  const options = parseOptions(s.options, `${spath}.options`, errors);
  const rawPoints = parseRawPoints(s.rawPoints, `${spath}.rawPoints`, errors);
  if (!options || !rawPoints) return null;
  const stroke: Stroke = {
    id: s.id,
    createdAt: isNum(s.createdAt) ? s.createdAt : 0,
    visible: typeof s.visible === 'boolean' ? s.visible : true,
    color: typeof s.color === 'string' ? s.color : '#000000',
    preset: typeof s.preset === 'string' ? s.preset : options.model,
    options,
    rawPoints,
  };
  if (s.cachedOutline !== undefined) {
    const outline = parseOutline(s.cachedOutline);
    if (outline && (outline.length === 0 || isClosedOutline(outline))) stroke.cachedOutline = outline;
    else warnings.push(`${spath}.cachedOutline: invalid or not closed; dropped (rebuildable from rawPoints)`);
  }
  return stroke;
}

/** 検証つきの小さな部品 (保存された Undo 履歴の読み込み用)。 */
export { parseOptions as parseStrokeOptions, parseRawPoints as parseStrokeRawPoints, parseOutline as parseOutlineCommands };

/** 1.x.y の比較用 (major は常に 1 なので minor, patch だけ) */
function versionTuple(v: string): [number, number] {
  const m = /^1\.(\d+)\.(\d+)$/.exec(v);
  return m ? [Number(m[1]), Number(m[2])] : [0, 0];
}

/** 古い形式 (1.0.x / 1.1.x) は、現在の形式のバージョンへ繰り上げる (内容は上の検証で移行済み)。新しいバージョンはそのまま保つ。 */
function migratedVersion(given: string): string {
  const [a1, a2] = versionTuple(given);
  const [b1, b2] = versionTuple(FORMAT_VERSION);
  return a1 > b1 || (a1 === b1 && a2 >= b2) ? given : FORMAT_VERSION;
}

/**
 * `.rhizo.json` の検証と正規化。構造の誤りは errors、補正できるものは warnings。
 * - 正規キー (U+XXXX / .notdef) と canvas.unicode の整合、サロゲート領域の拒否
 * - ストローク ID のプロジェクト内一意 (Lean uniqueIds)
 * - 壊れた / 閉じていない cachedOutline は捨てる (rawPoints から再構築できるため)
 * - `.notdef` が無ければ補う、nextStrokeId が不足していれば補正する
 */
export function validateProject(input: unknown): ValidationResult<Project> {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(input)) return { ok: false, errors: ['root: must be an object'] };

  if (typeof input.formatVersion !== 'string' || !/^1\.\d+\.\d+$/.test(input.formatVersion)) {
    errors.push('formatVersion: must be "1.x.y"');
  }
  if (input.projectType !== 'font' && input.projectType !== 'illustration') {
    errors.push('projectType: must be "font" or "illustration"');
  }
  const md = input.metadata;
  if (
    !isObj(md) ||
    typeof md.title !== 'string' ||
    typeof md.createdAt !== 'string' ||
    typeof md.updatedAt !== 'string' ||
    !isNum(md.unitsPerEm) ||
    md.unitsPerEm <= 0 ||
    !isNum(md.ascender) ||
    !isNum(md.descender)
  ) {
    errors.push('metadata: title/createdAt/updatedAt (string), unitsPerEm (> 0), ascender, descender (number) are required');
  }
  if (!isObj(input.canvases)) errors.push('canvases: must be an object');
  if (errors.length > 0 || !isObj(input.canvases) || !isObj(md)) return { ok: false, errors };

  const canvases: Record<string, Canvas> = {};
  const seenIds = new Set<number>();
  let maxId = 0;
  let maxVariantId = 0;
  const legacy: string[] = [];

  const parseStrokes = (raw: readonly unknown[], base: string): Stroke[] => {
    const strokes: Stroke[] = [];
    raw.forEach((s, i) => {
      const spath = `${base}[${i}]`;
      if (!isObj(s)) {
        errors.push(`${spath}: must be an object`);
        return;
      }
      if (!isNum(s.id) || !Number.isInteger(s.id) || s.id < 1) {
        errors.push(`${spath}.id: must be a positive integer`);
        return;
      }
      if (seenIds.has(s.id)) {
        errors.push(`${spath}.id: duplicate stroke id ${s.id}`);
        return;
      }
      seenIds.add(s.id);
      maxId = Math.max(maxId, s.id);
      const stroke = parseStroke(s, spath, errors, warnings);
      if (stroke) strokes.push(stroke);
    });
    return strokes;
  };

  for (const [key, c] of Object.entries(input.canvases)) {
    const cpath = `canvases[${JSON.stringify(key)}]`;
    if (!isValidCanvasKey(key)) {
      errors.push(`${cpath}: key must be ".notdef" or a canonical "U+XXXX" Unicode scalar key`);
      continue;
    }
    if (!isObj(c)) {
      errors.push(`${cpath}: must be an object`);
      continue;
    }
    const ligaSeq = parseLigaKey(key);
    const vs = parseVariationKey(key);
    const cp = key === NOTDEF_KEY || ligaSeq || vs ? null : parseGlyphKey(key);
    if (c.unicode !== cp) errors.push(`${cpath}.unicode: must be ${cp === null ? 'null' : cp} for key ${key}`);
    if (c.advanceWidth !== undefined && (!isNum(c.advanceWidth) || c.advanceWidth < 0)) {
      errors.push(`${cpath}.advanceWidth: must be a non-negative number`);
    }
    let variants: Variant[] = [];
    if (Array.isArray(c.variants)) {
      const seenV = new Set<number>();
      (c.variants as unknown[]).forEach((v, i) => {
        const vpath = `${cpath}.variants[${i}]`;
        if (!isObj(v)) {
          errors.push(`${vpath}: must be an object`);
          return;
        }
        if (!isNum(v.id) || !Number.isInteger(v.id) || v.id < 1 || seenV.has(v.id)) {
          errors.push(`${vpath}.id: must be a unique positive integer`);
          return;
        }
        if (!Array.isArray(v.strokes)) {
          errors.push(`${vpath}.strokes: must be an array`);
          return;
        }
        seenV.add(v.id);
        maxVariantId = Math.max(maxVariantId, v.id);
        variants.push({
          id: v.id,
          name: typeof v.name === 'string' && v.name !== '' ? v.name : `案${i + 1}`,
          deletedAt: isNum(v.deletedAt) ? v.deletedAt : null,
          strokes: parseStrokes(v.strokes as unknown[], `${vpath}.strokes`),
        });
      });
    } else if (Array.isArray(c.strokes)) {
      // 旧形式 (1.0.x): 文字ごとの strokes を、単一の候補へ自動移行する
      variants = [{ id: 0, name: '案1', deletedAt: null, strokes: parseStrokes(c.strokes as unknown[], `${cpath}.strokes`) }];
      legacy.push(key);
    } else {
      errors.push(`${cpath}.variants: must be an array`);
      continue;
    }
    const canvas: Canvas = {
      glyphName: typeof c.glyphName === 'string' && c.glyphName !== '' ? c.glyphName : ligaSeq ? ligatureGlyphName(ligaSeq) : vs ? variationGlyphName(vs.base, vs.selector) : cp === null ? '.notdef' : glyphNameFor(cp),
      unicode: cp,
      label: typeof c.label === 'string' ? c.label : ligaSeq ? ligatureLabel(ligaSeq) : vs ? variationLabel(vs.base, vs.selector) : cp === null ? '未定義 (.notdef)' : labelFor(cp),
      advanceWidth: isNum(c.advanceWidth) ? c.advanceWidth : 1000,
      deletedAt: key !== NOTDEF_KEY && isNum(c.deletedAt) ? c.deletedAt : null,
      activeVariantId: isNum(c.activeVariantId) ? c.activeVariantId : -1,
      variants,
    };
    if (typeof c.feature === 'string') canvas.feature = c.feature;
    canvases[key] = canvas;
  }
  if (errors.length > 0) return { ok: false, errors };

  const givenNextVariant = input.nextVariantId;
  let nextVariantId = isNum(givenNextVariant) && Number.isInteger(givenNextVariant) && givenNextVariant > maxVariantId ? givenNextVariant : maxVariantId + 1;
  if (givenNextVariant !== undefined && nextVariantId !== givenNextVariant) warnings.push(`nextVariantId: corrected to ${nextVariantId}`);
  for (const key of legacy) {
    canvases[key]!.variants[0]!.id = nextVariantId++;
    canvases[key]!.activeVariantId = canvases[key]!.variants[0]!.id;
    warnings.push(`canvases[${JSON.stringify(key)}]: migrated legacy strokes to a single variant`);
  }
  if (!(NOTDEF_KEY in canvases)) {
    canvases[NOTDEF_KEY] = createNotdefCanvas(nextVariantId++);
    warnings.push('canvases: ".notdef" was missing and has been added');
  }
  for (const [key, canvas] of Object.entries(canvases)) {
    // 常に有効な候補が 1 つ以上あり、採用中の候補が有効であるようにする (Lean: validActiveVariant)
    if (!canvas.variants.some((v) => v.deletedAt === null)) {
      canvas.variants.unshift(emptyVariant(nextVariantId++, canvas.variants.length + 1));
      warnings.push(`canvases[${JSON.stringify(key)}]: no live variant; an empty one was added`);
    }
    if (!canvas.variants.some((v) => v.id === canvas.activeVariantId && v.deletedAt === null)) {
      if (!legacy.includes(key) && canvas.activeVariantId !== -1) warnings.push(`canvases[${JSON.stringify(key)}]: activeVariantId corrected`);
      canvas.activeVariantId = canvas.variants.find((v) => v.deletedAt === null)!.id;
    }
  }

  // 合字の規則。不正なもの・対象のグリフが無いものは捨て、専用グリフがあるのに規則が無いときは補う
  const ligatures: LigatureRule[] = [];
  const seenSeq = new Set<string>();
  if (input.ligatures !== undefined && !Array.isArray(input.ligatures)) warnings.push('ligatures: must be an array; dropped');
  (Array.isArray(input.ligatures) ? (input.ligatures as unknown[]) : []).forEach((r, i) => {
    const lpath = `ligatures[${i}]`;
    if (!isObj(r) || !isLigatureSequence(r.sequence) || typeof r.target !== 'string') {
      warnings.push(`${lpath}: invalid (sequence must be 2-8 Unicode scalars, target a canvas key); dropped`);
      return;
    }
    const seq = r.sequence;
    const target = r.target;
    const own = ligaKey(seq);
    if (!isValidCanvasKey(target) || target === NOTDEF_KEY || (parseLigaKey(target) !== null && target !== own)) {
      warnings.push(`${lpath}: invalid target ${JSON.stringify(target)}; dropped`);
      return;
    }
    if (!(target in canvases)) {
      warnings.push(`${lpath}: target glyph ${JSON.stringify(target)} does not exist; dropped`);
      return;
    }
    if (seenSeq.has(own)) {
      warnings.push(`${lpath}: duplicate sequence; dropped`);
      return;
    }
    seenSeq.add(own);
    ligatures.push({ sequence: [...seq], target });
  });
  for (const key of Object.keys(canvases)) {
    const seq = parseLigaKey(key);
    if (seq && !seenSeq.has(key)) {
      seenSeq.add(key);
      ligatures.push({ sequence: seq, target: key });
      warnings.push(`ligatures: rule for ${JSON.stringify(key)} was missing and has been added`);
    }
  }

  const givenNext = input.nextStrokeId;
  let nextStrokeId: number;
  if (isNum(givenNext) && Number.isInteger(givenNext) && givenNext > maxId) {
    nextStrokeId = givenNext;
  } else {
    if (givenNext !== undefined) warnings.push(`nextStrokeId: corrected to ${maxId + 1}`);
    nextStrokeId = maxId + 1;
  }

  const project: Project = {
    formatVersion: migratedVersion(input.formatVersion as string),
    projectType: input.projectType as ProjectType,
    metadata: {
      title: md.title as string,
      createdAt: md.createdAt as string,
      updatedAt: md.updatedAt as string,
      unitsPerEm: md.unitsPerEm as number,
      ascender: md.ascender as number,
      descender: md.descender as number,
    },
    nextStrokeId,
    nextVariantId,
    canvases,
  };
  if (md.font !== undefined) {
    const f = sanitizeFontSettings(md.font);
    warnings.push(...f.warnings);
    if (f.value) project.metadata.font = f.value;
  }
  if (ligatures.length > 0) project.ligatures = ligatures;
  if (input.penPresets !== undefined) {
    const customs = customPresets(normalizeLibrary(input.penPresets)).map(toStoredPreset);
    const given = Array.isArray(input.penPresets) ? input.penPresets.length : 0;
    if (customs.length !== given) warnings.push(`penPresets: ${given - customs.length} invalid item(s) dropped`);
    project.penPresets = customs;
  }
  return { ok: true, value: project, warnings };
}
