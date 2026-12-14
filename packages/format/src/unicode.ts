/** `.notdef` 専用キャンバスのキー (unicode: null)。SPEC §3.1-2 */
export const NOTDEF_KEY = '.notdef';
export const MAX_CODE_POINT = 0x10ffff;

/** Unicode スカラ値か。0x0000〜0x10FFFF の整数で、単独サロゲート (D800〜DFFF) は除く。 */
export function isUnicodeScalar(cp: unknown): cp is number {
  return (
    typeof cp === 'number' &&
    Number.isInteger(cp) &&
    cp >= 0 &&
    cp <= MAX_CODE_POINT &&
    !(cp >= 0xd800 && cp <= 0xdfff)
  );
}

export function isNonBmp(cp: number): boolean {
  return cp > 0xffff;
}

/** 正規キー: `U+` + 大文字 16 進、最低 4 桁 (例: U+3042 / U+20BB7 / U+10FFFF)。 */
export function glyphKey(cp: number): string {
  if (!isUnicodeScalar(cp)) throw new RangeError(`Not a Unicode scalar value: ${String(cp)}`);
  return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** 正規キーのみ受理する。小文字・余分な先頭ゼロ・範囲外・サロゲートは null。 */
export function parseGlyphKey(key: string): number | null {
  const m = /^U\+([0-9A-F]{4,6})$/.exec(key);
  if (!m) return null;
  const cp = parseInt(m[1]!, 16);
  if (!isUnicodeScalar(cp)) return null;
  return glyphKey(cp) === key ? cp : null;
}

export function isValidCanvasKey(key: string): boolean {
  return key === NOTDEF_KEY || parseGlyphKey(key) !== null || parseLigaKey(key) !== null || parseVariationKey(key) !== null;
}

// ---- リガチャー (OpenType `liga` / GSUB LookupType 4) の専用グリフのキー ----

export const LIGA_PREFIX = 'liga:';
export const MIN_LIGATURE_LENGTH = 2;
/** 合字の構成文字の最大数。ZWJ で連結した絵文字列 (家族・職業の絵文字など) が 7〜11 個になるので、余裕をもって 24 */
export const MAX_LIGATURE_LENGTH = 24;

/** 合字の構成文字列 (コードポイントの並び) として有効か。2〜24 個で、すべて Unicode スカラ値。 */
export function isLigatureSequence(seq: unknown): seq is number[] {
  return Array.isArray(seq) && seq.length >= MIN_LIGATURE_LENGTH && seq.length <= MAX_LIGATURE_LENGTH && seq.every(isUnicodeScalar);
}

/** 専用の合字グリフのキー: `liga:U+0066+U+0069` (構成文字の正規キーを `+` でつなぐ)。 */
export function ligaKey(seq: readonly number[]): string {
  if (!isLigatureSequence(seq)) throw new RangeError(`Not a valid ligature sequence: ${JSON.stringify(seq)}`);
  return LIGA_PREFIX + seq.map(glyphKey).join('+');
}

/** 正規の合字キーだけを受理し、構成文字を返す。それ以外 (小文字・余分な空白・個数の範囲外) は null。 */
export function parseLigaKey(key: string): number[] | null {
  if (!key.startsWith(LIGA_PREFIX)) return null;
  const parts = key.slice(LIGA_PREFIX.length).split('+');
  // `U+0066+U+0069` は '+' で割ると ['U', '0066', 'U', '0069'] になるので、'U' と 16 進を組にして戻す
  if (parts.length < 2 || parts.length % 2 !== 0) return null;
  const seq: number[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    if (parts[i] !== 'U') return null;
    const cp = parseGlyphKey(`U+${parts[i + 1]}`);
    if (cp === null) return null;
    seq.push(cp);
  }
  return isLigatureSequence(seq) && ligaKey(seq) === key ? seq : null;
}

export const isLigaKey = (key: string): boolean => parseLigaKey(key) !== null;

// ---- 異体字 (Unicode 異体字シーケンス: SVS / IVS) の専用グリフのキー ----

export const VS_PREFIX = 'vs:';
/** 標準化された異体字シーケンスの選択子 VS1〜VS16 (SVS) */
export const SVS_SELECTOR_MIN = 0xfe00;
export const SVS_SELECTOR_MAX = 0xfe0f;
/** 表意文字の異体字シーケンスの選択子 VS17〜VS256 (IVS) */
export const IVS_SELECTOR_MIN = 0xe0100;
export const IVS_SELECTOR_MAX = 0xe01ef;

/** 異体字選択子か: 'svs' (U+FE00..U+FE0F) / 'ivs' (U+E0100..U+E01EF) / null */
export function variationSelectorKind(cp: number): 'svs' | 'ivs' | null {
  if (!Number.isInteger(cp)) return null;
  if (cp >= SVS_SELECTOR_MIN && cp <= SVS_SELECTOR_MAX) return 'svs';
  if (cp >= IVS_SELECTOR_MIN && cp <= IVS_SELECTOR_MAX) return 'ivs';
  return null;
}

/** 選択子の番号 (VS1〜VS256)。選択子でなければ null */
export function variationSelectorNumber(cp: number): number | null {
  const kind = variationSelectorKind(cp);
  return kind === 'svs' ? cp - SVS_SELECTOR_MIN + 1 : kind === 'ivs' ? cp - IVS_SELECTOR_MIN + 17 : null;
}

/** 番号 (1〜256) から選択子のコードポイント。範囲外は null */
export function variationSelectorFromNumber(n: number): number | null {
  if (!Number.isInteger(n) || n < 1 || n > 256) return null;
  return n <= 16 ? SVS_SELECTOR_MIN + n - 1 : IVS_SELECTOR_MIN + n - 17;
}

/** 異体字シーケンスとして有効な組か: 基底は Unicode スカラ値で、選択子自身ではない。選択子は SVS / IVS の範囲。 */
export function isVariationSequence(base: unknown, selector: unknown): base is number {
  return typeof base === 'number' && typeof selector === 'number' && isUnicodeScalar(base) && variationSelectorKind(base) === null && variationSelectorKind(selector) !== null;
}

/** 異体字の専用グリフのキー: `vs:U+8FBB+U+E0101` (基底 + 選択子の正規キーを `+` でつなぐ)。 */
export function variationKey(base: number, selector: number): string {
  if (!isVariationSequence(base, selector)) throw new RangeError(`Not a valid variation sequence: ${JSON.stringify([base, selector])}`);
  return `${VS_PREFIX}${glyphKey(base)}+${glyphKey(selector)}`;
}

/** 正規の異体字キーだけを受理し、基底と選択子を返す。それ以外 (小文字・個数違い・選択子でないもの) は null。 */
export function parseVariationKey(key: string): { base: number; selector: number } | null {
  if (!key.startsWith(VS_PREFIX)) return null;
  const parts = key.slice(VS_PREFIX.length).split('+');
  // `U+8FBB+U+E0101` は '+' で割ると ['U', '8FBB', 'U', 'E0101']
  if (parts.length !== 4 || parts[0] !== 'U' || parts[2] !== 'U') return null;
  const base = parseGlyphKey(`U+${parts[1]}`);
  const selector = parseGlyphKey(`U+${parts[3]}`);
  if (base === null || selector === null || !isVariationSequence(base, selector)) return null;
  return variationKey(base, selector) === key ? { base, selector } : null;
}

export const isVariationKey = (key: string): boolean => parseVariationKey(key) !== null;

/** 異体字グリフ名: 基底と選択子のグリフ名を `_` でつなぐ (例: uni8FBB_uE0101)。 */
export function variationGlyphName(base: number, selector: number): string {
  if (!isVariationSequence(base, selector)) throw new RangeError(`Not a valid variation sequence: ${JSON.stringify([base, selector])}`);
  return `${glyphNameFor(base)}_${glyphNameFor(selector)}`;
}

/** 異体字の表示ラベル: 基底文字 + 選択子の番号 (例: 辻 VS17)。 */
export function variationLabel(base: number, selector: number): string {
  if (!isVariationSequence(base, selector)) throw new RangeError(`Not a valid variation sequence: ${JSON.stringify([base, selector])}`);
  return `${String.fromCodePoint(base)} VS${variationSelectorNumber(selector)}`;
}

/** グリフ名の最大長 (CFF / OpenType の実用上の上限。書き出しの VALID_GLYPH_NAME と同じ) */
export const MAX_GLYPH_NAME_LENGTH = 63;

/** 文字列の FNV-1a (32 ビット) を 8 桁の 16 進にする (長い合字のグリフ名を、同じ入力なら同じ短い名前にするため) */
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).toUpperCase().padStart(8, '0');
}

/**
 * 合字グリフ名: 構成文字のグリフ名を `_` でつなぐ (AGL の慣習。例: uni0066_uni0069)。
 * 長くて 63 文字を超えるとき (構成文字が多い絵文字列など) は、キーから決まる短い名前 `liga_XXXXXXXX` にする。
 */
export function ligatureGlyphName(seq: readonly number[]): string {
  if (!isLigatureSequence(seq)) throw new RangeError(`Not a valid ligature sequence: ${JSON.stringify(seq)}`);
  const joined = seq.map(glyphNameFor).join('_');
  return joined.length <= MAX_GLYPH_NAME_LENGTH ? joined : `liga_${fnv1a(ligaKey(seq))}`;
}

/** 合字の表示ラベル (構成文字そのもの)。 */
export function ligatureLabel(seq: readonly number[]): string {
  if (!isLigatureSequence(seq)) throw new RangeError(`Not a valid ligature sequence: ${JSON.stringify(seq)}`);
  return String.fromCodePoint(...seq);
}

/** AGL 風のグリフ名: BMP は uniXXXX、非 BMP は uXXXXX(X)。 */
export function glyphNameFor(cp: number): string {
  if (!isUnicodeScalar(cp)) throw new RangeError(`Not a Unicode scalar value: ${String(cp)}`);
  const hex = cp.toString(16).toUpperCase();
  return isNonBmp(cp) ? `u${hex}` : `uni${hex.padStart(4, '0')}`;
}

// ---- ゼロ幅・不可視の制御文字 (ZWJ など) ----

/** 不可視でゼロ幅の文字。単体では何も描かず、送り幅も 0 (合字の構成要素として使う: ZWJ で連結する絵文字列など)。 */
const ZERO_WIDTH_NAMES = new Map<number, string>([
  [0x200b, 'ZWSP'], // ゼロ幅スペース
  [0x200c, 'ZWNJ'], // ゼロ幅非接合子
  [0x200d, 'ZWJ'], // ゼロ幅接合子
  [0x2060, 'WJ'], // ワードジョイナー
  [0xfeff, 'ZWNBSP'], // ゼロ幅ノーブレークスペース (BOM)
  [0xfe0e, 'VS15'], // テキスト表示の選択子
  [0xfe0f, 'VS16'], // 絵文字表示の選択子
]);

/** ゼロ幅・不可視の文字か (既定の送り幅 0、合字の下絵でスロットを取らない、書き出しで自動的に空グリフにする) */
export const isZeroWidthChar = (cp: number): boolean => ZERO_WIDTH_NAMES.has(cp);

/** キャンバスの表示ラベル (その文字自身)。ゼロ幅の文字は見えないので `ZWJ` のような名前にする。 */
export function labelFor(cp: number): string {
  if (!isUnicodeScalar(cp)) throw new RangeError(`Not a Unicode scalar value: ${String(cp)}`);
  return ZERO_WIDTH_NAMES.get(cp) ?? String.fromCodePoint(cp);
}

/**
 * 文字列をコードポイント単位に分解する。サロゲートペアを分裂させない
 * (`for…of` はコードポイント単位で反復する)。単独サロゲートは invalid に分ける。
 */
export function splitScalars(text: string): { scalars: number[]; invalid: string[] } {
  const scalars: number[] = [];
  const invalid: string[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (isUnicodeScalar(cp)) scalars.push(cp);
    else invalid.push(ch);
  }
  return { scalars, invalid };
}

/** 範囲指定 (`U+3041..U+3096`) で展開してよい最大の件数 */
export const MAX_RANGE_EXPANSION = 4096;

/** 表記の直後の条件: 末尾・英数字以外・次の表記の始まり。`0xdog` のような普通の文字列を表記と誤認しないため。 */
const TOKEN_END = '(?=$|[^0-9A-Za-z]|U\\+|0x)';
const HEX_TOKEN = new RegExp(`^(?:U\\+|0x)([0-9A-Fa-f]+)${TOKEN_END}`, 'i');
const RANGE_TAIL = new RegExp(`^\\.\\.(?:U\\+|0x)?([0-9A-Fa-f]+)${TOKEN_END}`, 'i');
const SEPARATORS = /^[\s,;、，]+/;

/**
 * 文字追加欄の入力を、コードポイントの並びにする。`splitScalars` に加えて、16 進のコードポイント表記も認識する:
 *   - `U+3042` / `u+10ffff` / `0x20BB7` (接頭辞は大文字小文字を区別しない)
 *   - 範囲 `U+3041..U+3043` (後ろの接頭辞は省略可。`U+3041..3043`)。展開は MAX_RANGE_EXPANSION 件まで
 *   - 表記どうし・表記の後ろの区切り (空白・`,`・`;`・`、`) は読み飛ばす
 * 表記でないものは文字そのもの。単独の `U` や `0`、`0xdog` のように表記として終わらないものも文字として扱う。
 * 単独サロゲート (U+D800..U+DFFF) と U+10FFFF 超えは無効として invalid に返す (範囲の内側のサロゲートは読み飛ばす)。
 */
export function parseGlyphInput(text: string): { scalars: number[]; invalid: string[] } {
  const scalars: number[] = [];
  const invalid: string[] = [];
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const m = HEX_TOKEN.exec(rest);
    if (m) {
      let consumed = m[0].length;
      const lo = hexValue(m[1]!);
      const r = RANGE_TAIL.exec(rest.slice(consumed));
      if (r) {
        const hi = hexValue(r[1]!);
        consumed += r[0].length;
        const shown = rest.slice(0, consumed);
        if (!isUnicodeScalar(lo) || !isUnicodeScalar(hi) || lo > hi || hi - lo + 1 > MAX_RANGE_EXPANSION) invalid.push(shown);
        else for (let cp = lo; cp <= hi; cp++) if (isUnicodeScalar(cp)) scalars.push(cp);
      } else if (isUnicodeScalar(lo)) scalars.push(lo);
      else invalid.push(rest.slice(0, consumed));
      i += consumed;
      const sep = SEPARATORS.exec(text.slice(i));
      if (sep) i += sep[0].length;
      continue;
    }
    const cp = text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    if (isUnicodeScalar(cp)) scalars.push(cp);
    else invalid.push(ch);
    i += ch.length;
  }
  return { scalars, invalid };
}

/** 16 進の文字列を数値にする。桁が多すぎるもの (U+10FFFF を超える) は Infinity (無効) にする。 */
function hexValue(hex: string): number {
  return hex.length > 8 ? Infinity : parseInt(hex, 16);
}

/** 重複を除き、最初の出現順を保つ。 */
export function uniqueScalars(scalars: readonly number[]): number[] {
  return [...new Set(scalars)];
}

export function scalarsToString(scalars: readonly number[]): string {
  return scalars.map((cp) => String.fromCodePoint(cp)).join('');
}
