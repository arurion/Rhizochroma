/// <reference path="./opentype.js.d.ts" />
import type { PathCommand } from '@rhizochroma/core';
import {
  NOTDEF_KEY,
  activeStrokes,
  createCanvasForCodePoint,
  glyphKey,
  glyphNameFor,
  isLigatureSequence,
  isZeroWidthChar,
  isUnicodeScalar,
  ligaKey,
  ligatureGlyphName,
  parseGlyphKey,
  parseLigaKey,
  parseVariationKey,
  variationGlyphName,
  type Canvas,
  type LigatureRule,
  type Project,
} from '@rhizochroma/format';
import * as otNamespace from 'opentype.js';
import { appendCmapFormat14, type UvsMapping } from './cmapFormat14';
import { resolveProjectFont } from './projectFont';
import { hintCommands, type HintCommand, type HintOptions } from './hinting';
import { strokeOutline } from './svg';

/**
 * opentype.js 2.0.0 は CommonJS (UMD) と ESM の両方で配布される。Node (CJS 解決) では default にのみ
 * 名前空間が載るため、どちらでも動くように取り出す。
 */
type OpenType = (typeof otNamespace)['default'];
const ns = otNamespace as unknown as OpenType & { default?: OpenType };
const ot: OpenType = ns.default ?? ns;

export interface FontMetrics {
  unitsPerEm: number;
  ascender: number;
  descender: number;
}

export function metricsOf(project: Project): FontMetrics {
  const upm = Number.isFinite(project.metadata.unitsPerEm) ? Math.round(project.metadata.unitsPerEm) : 1000;
  return {
    unitsPerEm: Math.min(Math.max(upm, 16), 16384),
    ascender: Math.round(project.metadata.ascender),
    descender: Math.round(project.metadata.descender),
  };
}

/**
 * EM スクエア座標 (0..1000, y 下向き) → フォント座標 (y 上向き、ベースライン基準) (SPEC §4-3):
 *   x_font = x · upm / 1000,  y_font = ascender − y · upm / 1000
 */
export function emToFont(x: number, y: number, m: FontMetrics): { x: number; y: number } {
  return { x: (x * m.unitsPerEm) / 1000, y: m.ascender - (y * m.unitsPerEm) / 1000 };
}

function appendOutline(path: InstanceType<OpenType['Path']>, cmds: readonly PathCommand[], m: FontMetrics): void {
  for (const c of cmds) {
    switch (c.type) {
      case 'M': {
        const p = emToFont(c.x, c.y, m);
        path.moveTo(p.x, p.y);
        break;
      }
      case 'L': {
        const p = emToFont(c.x, c.y, m);
        path.lineTo(p.x, p.y);
        break;
      }
      case 'C': {
        const a = emToFont(c.cp1x, c.cp1y, m);
        const b = emToFont(c.cp2x, c.cp2y, m);
        const p = emToFont(c.x, c.y, m);
        path.curveTo(a.x, a.y, b.x, b.y, p.x, p.y);
        break;
      }
      case 'Z':
        path.close();
        break;
    }
  }
}

/** フォント座標の Path をグリッドへ寄せた新しい Path にする (元の Path は変えない)。M/L/Q/C/Z の並びは変わらない。 */
export function hintPath(path: InstanceType<OpenType['Path']>, unitsPerEm: number, opts: HintOptions = {}): InstanceType<OpenType['Path']> {
  const hinted = hintCommands(path.commands as unknown as HintCommand[], unitsPerEm, opts);
  const out = new ot.Path();
  for (const c of hinted) {
    switch (c.type) {
      case 'M':
        out.moveTo(c.x, c.y);
        break;
      case 'L':
        out.lineTo(c.x, c.y);
        break;
      case 'C':
        out.curveTo(c.x1, c.y1, c.x2, c.y2, c.x, c.y);
        break;
      case 'Q':
        // opentype.js 2.0.0 の Path.quadTo の型は宣言していないので、コマンドを直接積む
        out.commands.push({ type: 'Q', x1: c.x1, y1: c.y1, x: c.x, y: c.y });
        break;
      case 'Z':
        out.close();
        break;
    }
  }
  return out;
}

/**
 * 採用中の案の表示中ストロークの輪郭を、フォント座標のひとつの Path にまとめる (重なりは nonzero で和集合になる)。
 * `hint` を渡すと、まとめたあとでグリッドへ寄せる (SPEC §3.3-C)。
 */
export function canvasToFontPath(canvas: Canvas, m: FontMetrics, hint?: HintOptions): InstanceType<OpenType['Path']> {
  const path = new ot.Path();
  for (const s of activeStrokes(canvas)) if (s.visible) appendOutline(path, strokeOutline(s), m);
  return hint ? hintPath(path, m.unitsPerEm, hint) : path;
}

export function hasVisibleStrokes(canvas: Canvas | undefined): boolean {
  return canvas !== undefined && activeStrokes(canvas).some((s) => s.visible);
}

/** 未描画の .notdef 用の標準グリフ: 枠 (外側 CCW + 内側 CW の穴)。 */
export function defaultNotdefPath(m: FontMetrics, advance: number): InstanceType<OpenType['Path']> {
  const path = new ot.Path();
  const l = Math.round(advance * 0.1);
  const r = Math.round(advance * 0.9);
  const b = 0;
  const t = m.ascender;
  const w = Math.max(1, Math.round(m.unitsPerEm * 0.05));
  path.moveTo(l, b);
  path.lineTo(r, b);
  path.lineTo(r, t);
  path.lineTo(l, t);
  path.close();
  path.moveTo(l + w, b + w);
  path.lineTo(l + w, t - w);
  path.lineTo(r - w, t - w);
  path.lineTo(r - w, b + w);
  path.close();
  return path;
}

const VALID_GLYPH_NAME = /^[A-Za-z_][A-Za-z0-9_.]{0,62}$/;

/** すでに使われている名前なら、末尾に `.1` `.2` … を付けて一意にする (63 文字以内) */
function uniqueName(name: string, used: ReadonlySet<string>): string {
  if (!used.has(name)) return name;
  for (let n = 1; ; n++) {
    const suffix = `.${n}`;
    const candidate = name.slice(0, 63 - suffix.length) + suffix;
    if (!used.has(candidate)) return candidate;
  }
}

export interface FontBuildOptions {
  /** ファミリー名 (日本語可。英語名・PostScript 名は ASCII に整え、元の名前は日本語の name レコードに書く) */
  familyName?: string;
  styleName?: string;
  /** PostScript 名 (省略・無効なら ファミリー名-スタイル名 から作る。常に ASCII に整える) */
  postScriptName?: string;
  /** ウェイト値 (OS/2 usWeightClass)。省略するとプロジェクトの設定 (既定 400) */
  weightClass?: number;
  /** ストロークが無い文字も (空のグリフとして) 含める。既定 false */
  includeEmpty?: boolean;
  /**
   * 簡易グリッドフィッティング (SPEC §3.3-C)。`true` で既定値、オブジェクトで細かく指定。
   * 未指定・`false` のときは出力を一切変えない。`.notdef` の標準の枠は対象外 (すでに整数座標)。
   */
  hinting?: boolean | HintOptions;
  /** 合字 (`liga`) を有効にするスクリプトタグ。既定は DFLT / latn / kana / hani */
  ligatureScripts?: string[];
}

/** 合字 (`liga`) を有効にするスクリプトの既定 (どの言語のテキストでも合字が効くように) */
export const DEFAULT_LIGATURE_SCRIPTS = ['DFLT', 'latn', 'kana', 'hani'];

/** 書き出した合字の規則 (GSUB LookupType 4 の 1 件) */
export interface BuiltLigature {
  sequence: number[];
  /** 置換先のキャンバスのキー (専用グリフ `liga:…` か、既存の `U+XXXX`) */
  target: string;
  /** 構成グリフ・置換先グリフの番号 */
  componentGlyphs: number[];
  glyph: number;
}

/** 書き出しで気づいた問題 (規則を書き出せなかった理由など)。UI でそのまま表示できる文言を持つ。 */
export interface BuildWarning {
  code: 'ligature-component-missing' | 'ligature-target-missing' | 'variation-base-missing';
  sequence: number[];
  message: string;
}

export interface BuiltFont {
  font: InstanceType<OpenType['Font']>;
  /** フォントに含めた Unicode スカラ値 (昇順) */
  codePoints: number[];
  /** 含めなかったキャンバスとその理由 */
  skipped: { key: string; reason: 'no-strokes' | 'invalid-key' | 'trashed' }[];
  /** 書き出した合字の規則 (最長一致の順) */
  ligatures: BuiltLigature[];
  /** 書き出せなかった合字の規則など */
  warnings: BuildWarning[];
  /** 書き出した異体字 (基底 + 選択子 → グリフ番号。cmap Format 14 に入る) */
  variations: UvsMapping[];
  /** 合字の構成要素として、描画なしで自動的に含めたゼロ幅・不可視の文字 (ZWJ など。送り幅 0・空の輪郭) */
  invisibleGlyphs: number[];
  /**
   * .otf のバイト列。**書き出しはこちらを使う**: `font.toArrayBuffer()` は opentype.js の出力そのままで、
   * 異体字 (cmap Format 14) は含まない。異体字が無ければ同じ内容。
   */
  toArrayBuffer(): ArrayBuffer;
}

/**
 * プロジェクトから OpenType フォントを組み立てる。
 * - インデックス 0 は必ず `.notdef` (手書き済みならそれ、未描画なら標準の枠)。
 * - 書き出すのは各文字の**採用中の案 (activeVariantId)** だけ。ゴミ箱の文字は除外する。
 * - 文字は Unicode スカラ値の昇順。非 BMP (U+10000 以降) があれば opentype.js が cmap format 12 を出力する。
 * - グリフ名が不正・重複する場合は `uniXXXX` / `uXXXXX` に置き換える。
 */
/** 規則の並び: 構成文字の数が多い順 (最長一致)、同数は構成文字のコードポイント順 */
function byLongestMatch(a: LigatureRule, b: LigatureRule): number {
  if (a.sequence.length !== b.sequence.length) return b.sequence.length - a.sequence.length;
  for (let i = 0; i < a.sequence.length; i++) if (a.sequence[i] !== b.sequence[i]) return a.sequence[i]! - b.sequence[i]!;
  return 0;
}

export function buildFont(project: Project, opts: FontBuildOptions = {}): BuiltFont {
  const m = metricsOf(project);
  const scale = m.unitsPerEm / 1000;
  const hint: HintOptions | undefined = opts.hinting === true ? {} : opts.hinting || undefined;
  const glyphs: InstanceType<OpenType['Glyph']>[] = [];
  const skipped: BuiltFont['skipped'] = [];

  const notdefCanvas = project.canvases[NOTDEF_KEY];
  const notdefAdvance = Math.round((notdefCanvas?.advanceWidth ?? 1000) * scale);
  glyphs.push(
    new ot.Glyph({
      name: '.notdef',
      advanceWidth: notdefAdvance,
      path: hasVisibleStrokes(notdefCanvas) ? canvasToFontPath(notdefCanvas!, m, hint) : defaultNotdefPath(m, notdefAdvance),
    }),
  );

  const entries: { cp: number; canvas: Canvas }[] = [];
  const ligaEntries: { key: string; seq: number[]; canvas: Canvas }[] = [];
  const vsEntries: { key: string; base: number; selector: number; canvas: Canvas }[] = [];
  for (const [key, canvas] of Object.entries(project.canvases)) {
    if (key === NOTDEF_KEY) continue;
    const vs = parseVariationKey(key);
    if (vs) {
      // 異体字の専用グリフ (unicode を持たない。cmap の通常のサブテーブルには入れず、Format 14 に (基底, 選択子) として入れる)
      if (canvas.deletedAt !== null) skipped.push({ key, reason: 'trashed' });
      else if (!opts.includeEmpty && !hasVisibleStrokes(canvas)) skipped.push({ key, reason: 'no-strokes' });
      else vsEntries.push({ key, base: vs.base, selector: vs.selector, canvas });
      continue;
    }
    const seq = parseLigaKey(key);
    if (seq) {
      // 合字の専用グリフ (unicode を持たない。cmap には入れず、GSUB の置換先になる)
      if (canvas.deletedAt !== null) skipped.push({ key, reason: 'trashed' });
      else if (!opts.includeEmpty && !hasVisibleStrokes(canvas)) skipped.push({ key, reason: 'no-strokes' });
      else ligaEntries.push({ key, seq, canvas });
      continue;
    }
    const cp = parseGlyphKey(key);
    if (cp === null || !isUnicodeScalar(cp)) {
      skipped.push({ key, reason: 'invalid-key' });
      continue;
    }
    if (canvas.deletedAt !== null) {
      skipped.push({ key, reason: 'trashed' }); // ゴミ箱の文字は書き出さない (Lean 定理21)
      continue;
    }
    if (!opts.includeEmpty && !hasVisibleStrokes(canvas)) {
      skipped.push({ key, reason: 'no-strokes' });
      continue;
    }
    entries.push({ cp, canvas });
  }
  // 合字の構成要素になっているゼロ幅・不可視の文字 (ZWJ・ZWNJ・VS15/16 など) は、描画 (ストローク) が無くても、
  // 送り幅 0・空の輪郭のグリフとして自動で含める (含めないと、その文字が cmap に無く、合字の規則が書き出せない)。
  // ユーザーが描いたグリフがあれば、それを使う。
  const haveCp = new Set(entries.map((e) => e.cp));
  const invisibleGlyphs: number[] = [];
  const referenced: number[][] = [...(project.ligatures ?? []).map((r) => r.sequence), ...ligaEntries.map((e) => e.seq)].filter(isLigatureSequence);
  for (const seq of referenced) {
    for (const cp of seq) {
      if (isZeroWidthChar(cp) && !haveCp.has(cp)) {
        haveCp.add(cp);
        invisibleGlyphs.push(cp);
        entries.push({ cp, canvas: createCanvasForCodePoint(cp) }); // 送り幅の既定は 0、輪郭は空
      }
    }
  }
  invisibleGlyphs.sort((a, b) => a - b);
  entries.sort((a, b) => a.cp - b.cp);

  const used = new Set<string>(['.notdef']);
  const codePoints: number[] = [];
  const indexByKey = new Map<string, number>(); // キャンバスのキー → グリフ番号 (GSUB で使う)
  for (const { cp, canvas } of entries) {
    let name = canvas.glyphName;
    if (!VALID_GLYPH_NAME.test(name) || used.has(name)) name = glyphNameFor(cp);
    used.add(name);
    indexByKey.set(glyphKey(cp), glyphs.length);
    glyphs.push(
      new ot.Glyph({
        name,
        unicode: cp,
        advanceWidth: Math.round(canvas.advanceWidth * scale),
        path: canvasToFontPath(canvas, m, hint),
      }),
    );
    codePoints.push(cp);
  }

  ligaEntries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const { key, seq, canvas } of ligaEntries) {
    let name = canvas.glyphName;
    if (!VALID_GLYPH_NAME.test(name) || used.has(name)) name = uniqueName(ligatureGlyphName(seq), used);
    used.add(name);
    indexByKey.set(key, glyphs.length);
    glyphs.push(new ot.Glyph({ name, advanceWidth: Math.round(canvas.advanceWidth * scale), path: canvasToFontPath(canvas, m, hint) }));
  }

  vsEntries.sort((a, b) => a.base - b.base || a.selector - b.selector);
  const variations: UvsMapping[] = [];
  const vsWarnings: BuildWarning[] = [];
  for (const { key, base, selector, canvas } of vsEntries) {
    let name = canvas.glyphName;
    if (!VALID_GLYPH_NAME.test(name) || used.has(name)) name = uniqueName(variationGlyphName(base, selector), used);
    used.add(name);
    indexByKey.set(key, glyphs.length);
    variations.push({ base, selector, glyph: glyphs.length });
    glyphs.push(new ot.Glyph({ name, advanceWidth: Math.round(canvas.advanceWidth * scale), path: canvasToFontPath(canvas, m, hint) }));
    // 基底の文字がフォントに無いと、ブラウザは (基底の文字ごと) 別のフォントへ切り替えるので、異体字は使われない
    if (!codePoints.includes(base)) {
      vsWarnings.push({ code: 'variation-base-missing', sequence: [base, selector], message: `異体字「${String.fromCodePoint(base)}」(VS${selector >= 0xe0100 ? selector - 0xe0100 + 17 : selector - 0xfe00 + 1}) の基底の文字「${String.fromCodePoint(base)}」のグリフがありません (未作成、または何も描かれていません)。基底の文字も描かないと、異体字は使われません` });
    }
  }

  // 名前とメタデータ: プロジェクトのフォント設定 (metadata.font) から決める。英語名と PostScript 名は ASCII に整える
  // (日本語のままだと OTS が CFF の Name INDEX で拒否する)。日本語などの元の名前は、name テーブルの日本語 (ja) レコードに残す。
  const pf = resolveProjectFont(project, { familyName: opts.familyName, styleName: opts.styleName, postScriptName: opts.postScriptName, weightClass: opts.weightClass });
  const names = pf.names;
  const font = new ot.Font({
    familyName: names.familyEn,
    styleName: names.styleName,
    fullName: names.fullNameEn,
    postScriptName: names.postScriptName,
    weightClass: pf.weightClass,
    version: pf.version,
    designer: pf.designer,
    copyright: pf.copyright,
    license: pf.license,
    licenseURL: pf.licenseUrl,
    unitsPerEm: m.unitsPerEm,
    ascender: m.ascender,
    descender: m.descender,
    glyphs,
    ...(pf.vendorId !== undefined ? { tables: { os2: { achVendID: pf.vendorId } } } : {}),
  });
  const local: Record<string, string | null | undefined> = {
    fontFamily: names.familyLocal,
    fullName: names.familyLocal === null ? null : `${names.familyLocal} ${names.styleName}`,
    designer: pf.designer,
    copyright: pf.copyright,
    license: pf.license,
  };
  for (const platform of ['windows', 'unicode'] as const) {
    const table = font.names[platform] as unknown as Record<string, Record<string, string>>;
    for (const [key, text] of Object.entries(local)) if (text && /[^\x00-\x7f]/.test(text) && table[key]) table[key]!.ja = text;
  }

  // 合字 (GSUB LookupType 4)。規則 = プロジェクトの ligatures + 規則の無い専用グリフ (保険)
  const rules = new Map<string, LigatureRule>();
  for (const r of project.ligatures ?? []) if (isLigatureSequence(r.sequence)) rules.set(ligaKey(r.sequence), r);
  for (const { key, seq } of ligaEntries) if (!rules.has(key)) rules.set(key, { sequence: seq, target: key });
  const ligatures: BuiltLigature[] = [];
  const warnings: BuildWarning[] = [];
  const label = (seq: readonly number[]): string => String.fromCodePoint(...seq);
  // 最長一致: 同じ先頭の文字から始まる合字は、長いものを先に登録する (先に一致したものが使われるため)
  for (const r of [...rules.values()].sort(byLongestMatch)) {
    const comps = r.sequence.map((cp) => indexByKey.get(glyphKey(cp)));
    const missing = r.sequence.filter((_, i) => comps[i] === undefined);
    if (missing.length > 0) {
      warnings.push({ code: 'ligature-component-missing', sequence: r.sequence, message: `合字「${label(r.sequence)}」は書き出せません: 構成文字「${label(missing)}」のグリフがありません (未作成、または何も描かれていません)` });
      continue;
    }
    const by = indexByKey.get(r.target);
    if (by === undefined) {
      warnings.push({ code: 'ligature-target-missing', sequence: r.sequence, message: `合字「${label(r.sequence)}」は書き出せません: 置換先のグリフ (${r.target}) がありません (未作成、または何も描かれていません)` });
      continue;
    }
    ligatures.push({ sequence: [...r.sequence], target: r.target, componentGlyphs: comps as number[], glyph: by });
  }
  for (const l of ligatures) for (const script of opts.ligatureScripts ?? DEFAULT_LIGATURE_SCRIPTS) font.substitution.add('liga', { sub: l.componentGlyphs, by: l.glyph }, script);
  warnings.push(...vsWarnings);
  const toArrayBuffer = (): ArrayBuffer => appendCmapFormat14(font.toArrayBuffer(), variations);
  return { font, codePoints, skipped, ligatures, warnings, variations, invisibleGlyphs, toArrayBuffer };
}

/** .otf (OpenType) のバイト列。 */
export function buildFontBuffer(project: Project, opts: FontBuildOptions = {}): ArrayBuffer {
  return buildFont(project, opts).toArrayBuffer();
}

/** 書き出したバイト列を opentype.js で読み戻す (検証・プレビュー用)。 */
export function parseFontBuffer(buffer: ArrayBuffer): InstanceType<OpenType['Font']> {
  return ot.parse(buffer);
}
