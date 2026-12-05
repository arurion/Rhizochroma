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
  export interface FontOptions {
    familyName: string;
    styleName: string;
    unitsPerEm: number;
    ascender: number;
    descender: number;
    glyphs: Glyph[];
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
  }
  export function parse(buffer: ArrayBuffer): Font;
  const opentype: { Path: typeof Path; Glyph: typeof Glyph; Font: typeof Font; parse: typeof parse };
  export default opentype;
}
