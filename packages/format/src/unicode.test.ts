import { describe, expect, it } from 'vitest';
import {
  glyphKey,
  glyphNameFor,
  isNonBmp,
  isUnicodeScalar,
  isValidCanvasKey,
  labelFor,
  parseGlyphKey,
  scalarsToString,
  splitScalars,
  uniqueScalars,
} from './unicode';

describe('unicode', () => {
  it('スカラ値: 0..0x10FFFF の整数、単独サロゲートは拒否', () => {
    expect(isUnicodeScalar(0)).toBe(true);
    expect(isUnicodeScalar(0x3042)).toBe(true);
    expect(isUnicodeScalar(0x10000)).toBe(true);
    expect(isUnicodeScalar(0x10ffff)).toBe(true);
    expect(isUnicodeScalar(0x110000)).toBe(false);
    expect(isUnicodeScalar(-1)).toBe(false);
    expect(isUnicodeScalar(1.5)).toBe(false);
    expect(isUnicodeScalar(NaN)).toBe(false);
    expect(isUnicodeScalar('a')).toBe(false);
    expect(isUnicodeScalar(0xd800)).toBe(false);
    expect(isUnicodeScalar(0xdfff)).toBe(false);
    expect(isUnicodeScalar(0xd7ff)).toBe(true);
    expect(isUnicodeScalar(0xe000)).toBe(true);
  });

  it('glyphKey は正規形 (大文字 16 進・最低 4 桁)。非 BMP も崩れない', () => {
    expect(glyphKey(0x41)).toBe('U+0041');
    expect(glyphKey(0x3042)).toBe('U+3042');
    expect(glyphKey(0x20bb7)).toBe('U+20BB7');
    expect(glyphKey(0x10ffff)).toBe('U+10FFFF');
    expect(() => glyphKey(0xd800)).toThrow(RangeError);
    expect(() => glyphKey(0x110000)).toThrow(RangeError);
  });

  it('parseGlyphKey は glyphKey の逆。非正規形・範囲外・サロゲートは null', () => {
    for (const cp of [0, 0x41, 0x3042, 0xffff, 0x10000, 0x20bb7, 0x10ffff]) {
      expect(parseGlyphKey(glyphKey(cp))).toBe(cp);
    }
    for (const bad of ['u+3042', 'U+3042x', 'U+03042', 'U+42', 'U+D800', 'U+DFFF', 'U+110000', 'U+', '', '3042', 'U+3a42']) {
      expect(parseGlyphKey(bad)).toBeNull();
    }
  });

  it('キャンバスキー: .notdef と正規キーだけ有効', () => {
    expect(isValidCanvasKey('.notdef')).toBe(true);
    expect(isValidCanvasKey('U+20BB7')).toBe(true);
    expect(isValidCanvasKey('.NOTDEF')).toBe(false);
    expect(isValidCanvasKey('a')).toBe(false);
  });

  it('グリフ名: BMP は uniXXXX、非 BMP は uXXXXX', () => {
    expect(glyphNameFor(0x3042)).toBe('uni3042');
    expect(glyphNameFor(0x41)).toBe('uni0041');
    expect(glyphNameFor(0x20bb7)).toBe('u20BB7');
    expect(glyphNameFor(0x1f600)).toBe('u1F600');
  });

  it('splitScalars: サロゲートペアを分裂させない (𠮷 は 1 文字、😀 も 1 文字)', () => {
    const { scalars, invalid } = splitScalars('a𠮷😀あ');
    expect(scalars).toEqual([0x61, 0x20bb7, 0x1f600, 0x3042]);
    expect(invalid).toEqual([]);
    expect('𠮷'.length).toBe(2); // UTF-16 では 2 要素。str[0] を使うと壊れる例
    expect(labelFor(0x20bb7)).toBe('𠮷');
  });

  it('splitScalars: 単独サロゲートは invalid に分ける', () => {
    const lone = String.fromCharCode(0xd800);
    const { scalars, invalid } = splitScalars(`a${lone}b`);
    expect(scalars).toEqual([0x61, 0x62]);
    expect(invalid).toEqual([lone]);
  });

  it('uniqueScalars / scalarsToString', () => {
    expect(uniqueScalars([1, 2, 1, 3, 2])).toEqual([1, 2, 3]);
    expect(scalarsToString([0x61, 0x20bb7])).toBe('a𠮷');
    expect(isNonBmp(0x20bb7)).toBe(true);
    expect(isNonBmp(0xffff)).toBe(false);
  });
});
