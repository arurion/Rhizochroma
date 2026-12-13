/**
 * opentype.js 2.0.0 は型定義を同梱していないため、使用する範囲だけを宣言する。
 * (@types/opentype.js は 1.x 向けで API が異なる)
 */
declare module 'opentype.js' {
  export class Path {
    constructor();
    moveTo(x: number, y: number): void;
    lineTo(x: number, y: number): void;
    curveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void;
    close(): void;
    commands: { type: string; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number }[];
  }
  export interface GlyphOptions {
    name?: string;
    unicode?: number;
    unicodes?: number[];
    advanceWidth?: number;
    path?: Path;
  }
  export class Glyph {
    constructor(options: GlyphOptions);
    index: number;
    name: string;
    unicode?: number;
    unicodes: number[];
    advanceWidth?: number;
    path: Path;
    getBoundingBox(): { x1: number; y1: number; x2: number; y2: number };
  }
  /** GSUB LookupType 4 (合字): sub = 構成グリフ番号の並び、by = 置換後のグリフ番号 */
  export interface LigatureSubstitution {
    sub: number[];
    by: number;
  }
  export class Substitution {
    add(feature: string, substitution: LigatureSubstitution, script?: string, language?: string): void;
    getLigatures(feature: string, script?: string, language?: string): LigatureSubstitution[];
  }
  export interface FontOptions {
    familyName: string;
    styleName: string;
    unitsPerEm: number;
    ascender: number;
    descender: number;
    glyphs: Glyph[];
    /** 省略すると `familyName styleName` */
    fullName?: string;
    /** 省略すると空白を除いた `familyName + styleName`。CFF の Name INDEX にも入るので ASCII でなければならない */
    postScriptName?: string;
    version?: string;
    designer?: string;
    manufacturer?: string;
    license?: string;
    licenseURL?: string;
    copyright?: string;
    tables?: { os2?: { achVendID?: string } };
    description?: string;
    /** OS/2 の usWeightClass (100〜900) */
    weightClass?: number;
  }
  export class Font {
    constructor(options: FontOptions);
    unitsPerEm: number;
    ascender: number;
    descender: number;
    numGlyphs: number;
    glyphs: { length: number; get(index: number): Glyph };
    charToGlyph(char: string): Glyph;
    toArrayBuffer(): ArrayBuffer;
    substitution: Substitution;
    tables: Record<string, unknown>;
    /** 名前 (プラットフォームごと。キー = 名前の種類、値 = 言語 → 文字列) */
    names: Record<string, unknown>;
    /** 文字列 → グリフ列 (GSUB の合字を適用する) */
    stringToGlyphs(text: string, options?: { features?: Record<string, boolean> }): Glyph[];
  }
  export function parse(buffer: ArrayBuffer): Font;
  const opentype: { Path: typeof Path; Glyph: typeof Glyph; Font: typeof Font; parse: typeof parse };
  export default opentype;
}
