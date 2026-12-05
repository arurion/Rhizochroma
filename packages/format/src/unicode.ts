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
  return key === NOTDEF_KEY || parseGlyphKey(key) !== null;
}

/** AGL 風のグリフ名: BMP は uniXXXX、非 BMP は uXXXXX(X)。 */
export function glyphNameFor(cp: number): string {
  if (!isUnicodeScalar(cp)) throw new RangeError(`Not a Unicode scalar value: ${String(cp)}`);
  const hex = cp.toString(16).toUpperCase();
  return isNonBmp(cp) ? `u${hex}` : `uni${hex.padStart(4, '0')}`;
}

/** キャンバスの表示ラベル (その文字自身)。 */
export function labelFor(cp: number): string {
  if (!isUnicodeScalar(cp)) throw new RangeError(`Not a Unicode scalar value: ${String(cp)}`);
  return String.fromCodePoint(cp);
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

/** 重複を除き、最初の出現順を保つ。 */
export function uniqueScalars(scalars: readonly number[]): number[] {
  return [...new Set(scalars)];
}

export function scalarsToString(scalars: readonly number[]): string {
  return scalars.map((cp) => String.fromCodePoint(cp)).join('');
}
