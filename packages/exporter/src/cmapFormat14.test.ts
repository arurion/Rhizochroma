import { describe, expect, it } from 'vitest';
import { appendCmapFormat14, buildFormat14Subtable, type UvsMapping } from './cmapFormat14';
import { buildFont, parseFontBuffer } from './opentype';
import { projectWith } from './testUtil';

/** 独立した小さなリーダー (opentype.js を介さない): sfnt のテーブルと、cmap の Format 14 */
interface Table { tag: string; checkSum: number; offset: number; length: number }
function readTables(buf: ArrayBuffer): Table[] {
  const dv = new DataView(buf);
  return Array.from({ length: dv.getUint16(4) }, (_, i) => {
    const r = 12 + 16 * i;
    return { tag: String.fromCharCode(...new Uint8Array(buf, r, 4)), checkSum: dv.getUint32(r + 4), offset: dv.getUint32(r + 8), length: dv.getUint32(r + 12) };
  });
}
function sumWords(buf: ArrayBuffer, start: number, len: number, zeroAt = -1): number {
  const u = new Uint8Array(buf);
  let sum = 0;
  for (let i = start; i < start + len; i += 4) {
    let w = 0;
    for (let k = 0; k < 4; k++) w = (w << 8) | (i + k < start + len && !(zeroAt >= 0 && i + k >= zeroAt && i + k < zeroAt + 4) ? u[i + k]! : 0);
    sum = (sum + (w >>> 0)) >>> 0;
  }
  return sum;
}
function cmapRecords(buf: ArrayBuffer): { platform: number; encoding: number; offset: number; abs: number }[] {
  const cmap = readTables(buf).find((t) => t.tag === 'cmap')!;
  const dv = new DataView(buf, cmap.offset, cmap.length);
  return Array.from({ length: dv.getUint16(2) }, (_, i) => ({ platform: dv.getUint16(4 + 8 * i), encoding: dv.getUint16(6 + 8 * i), offset: dv.getUint32(8 + 8 * i), abs: cmap.offset + dv.getUint32(8 + 8 * i) }));
}
/** Format 14 サブテーブルのバイト列 → { 選択子 → { 基底 → グリフ } } */
function readFormat14(bytes: Uint8Array): Record<number, Record<number, number>> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(dv.getUint16(0)).toBe(14);
  expect(dv.getUint32(2)).toBe(bytes.length); // length は自分の長さ
  const out: Record<number, Record<number, number>> = {};
  const n = dv.getUint32(6);
  let prevSel = -1;
  for (let i = 0; i < n; i++) {
    const r = 10 + 11 * i;
    const sel = (dv.getUint8(r) << 16) | (dv.getUint8(r + 1) << 8) | dv.getUint8(r + 2);
    expect(sel).toBeGreaterThan(prevSel); // 選択子は昇順
    prevSel = sel;
    expect(dv.getUint32(r + 3)).toBe(0); // Default UVS は持たない
    const off = dv.getUint32(r + 7);
    const cnt = dv.getUint32(off);
    let prevBase = -1;
    out[sel] = {};
    for (let k = 0; k < cnt; k++) {
      const o = off + 4 + 5 * k;
      const base = (dv.getUint8(o) << 16) | (dv.getUint8(o + 1) << 8) | dv.getUint8(o + 2);
      expect(base).toBeGreaterThan(prevBase); // 基底は昇順
      prevBase = base;
      out[sel]![base] = dv.getUint16(o + 3);
    }
  }
  return out;
}

const MAPS: UvsMapping[] = [
  { base: 0x8fbb, selector: 0xe0101, glyph: 2 },
  { base: 0x8fbb, selector: 0xe0100, glyph: 1 },
  { base: 0x20bb7, selector: 0xfe00, glyph: 3 },
  { base: 0x3042, selector: 0xfe00, glyph: 1 },
];
const baseFont = (): ArrayBuffer => buildFont(projectWith([0x8fbb, 0x3042, 0x20bb7])).font.toArrayBuffer(); // BMP + 非 BMP → cmap に Format 4 と 12

describe('buildFormat14Subtable', () => {
  it('バイト列を手計算と照合する (1 組: 長さ 10 + 11 + 4 + 5 = 30)', () => {
    const b = buildFormat14Subtable([{ base: 0x8fbb, selector: 0xe0101, glyph: 2 }]);
    expect(Array.from(b)).toEqual([
      0x00, 0x0e, // format 14
      0x00, 0x00, 0x00, 0x1e, // length 30
      0x00, 0x00, 0x00, 0x01, // numVarSelectorRecords
      0x0e, 0x01, 0x01, // varSelector U+E0101 (uint24)
      0x00, 0x00, 0x00, 0x00, // defaultUVSOffset
      0x00, 0x00, 0x00, 0x15, // nonDefaultUVSOffset = 21
      0x00, 0x00, 0x00, 0x01, // numUVSMappings
      0x00, 0x8f, 0xbb, 0x00, 0x02, // U+8FBB → glyph 2
    ]);
  });
  it('選択子・基底を昇順に並べ、同じ組の重複は先のものを残す。往復で同じ内容', () => {
    const r = readFormat14(buildFormat14Subtable([...MAPS, { base: 0x8fbb, selector: 0xe0101, glyph: 99 }]));
    expect(r).toEqual({ 0xfe00: { 0x3042: 1, 0x20bb7: 3 }, 0xe0100: { 0x8fbb: 1 }, 0xe0101: { 0x8fbb: 2 } });
  });
  it('グリフ番号・コードポイントが範囲外なら例外', () => {
    expect(() => buildFormat14Subtable([{ base: 0x41, selector: 0xfe00, glyph: 65536 }])).toThrow(RangeError);
    expect(() => buildFormat14Subtable([{ base: 0x41, selector: 0xfe00, glyph: -1 }])).toThrow(RangeError);
    expect(() => buildFormat14Subtable([{ base: 0x110000, selector: 0xfe00, glyph: 1 }])).toThrow(RangeError);
    expect(() => buildFormat14Subtable([{ base: 0x41, selector: 0x1000000, glyph: 1 }])).toThrow(RangeError);
  });
});

describe('appendCmapFormat14: sfnt を組み直して cmap に Format 14 (Platform 0, Encoding 5) を足す', () => {
  it('異体字が無ければ、入力をそのまま返す', () => {
    const buf = baseFont();
    expect(appendCmapFormat14(buf, [])).toBe(buf);
  });

  it('cmap: (0,5) のレコードが昇順の位置に入り、Format 14 の内容が読み戻せる。既存の Format 4 / 12 は 1 バイトも変わらない', () => {
    const before = baseFont();
    const after = appendCmapFormat14(before, MAPS);
    const rb = cmapRecords(before);
    const ra = cmapRecords(after);
    expect(rb.map((r) => [r.platform, r.encoding])).toEqual([[3, 1], [3, 10]]);
    expect(ra.map((r) => [r.platform, r.encoding])).toEqual([[0, 5], [3, 1], [3, 10]]); // (platform, encoding) の昇順
    const u8b = new Uint8Array(before);
    const u8a = new Uint8Array(after);
    const subLen = (u8: Uint8Array, abs: number): number => {
      const dv = new DataView(u8.buffer, u8.byteOffset);
      return dv.getUint16(abs) === 4 ? dv.getUint16(abs + 2) : dv.getUint32(abs + 4); // format 4: uint16 length / format 12: uint32 length
    };
    for (const [pl, en] of [[3, 1], [3, 10]] as const) {
      const b = rb.find((r) => r.platform === pl && r.encoding === en)!;
      const a = ra.find((r) => r.platform === pl && r.encoding === en)!;
      const len = subLen(u8b, b.abs);
      expect(Array.from(u8a.subarray(a.abs, a.abs + len)), `format ${pl},${en}`).toEqual(Array.from(u8b.subarray(b.abs, b.abs + len)));
    }
    const f14 = ra.find((r) => r.platform === 0 && r.encoding === 5)!;
    const len14 = new DataView(after).getUint32(f14.abs + 2);
    expect(readFormat14(u8a.slice(f14.abs, f14.abs + len14))).toEqual({ 0xfe00: { 0x3042: 1, 0x20bb7: 3 }, 0xe0100: { 0x8fbb: 1 }, 0xe0101: { 0x8fbb: 2 } });
  });

  it('テーブルディレクトリ: 4 バイト境界・重なりなし・範囲内、cmap 以外のテーブルは内容が同じ', () => {
    const before = baseFont();
    const after = appendCmapFormat14(before, MAPS);
    const tb = readTables(before);
    const ta = readTables(after);
    expect(ta.map((t) => t.tag)).toEqual(tb.map((t) => t.tag)); // 並びも同じ
    const sorted = [...ta].sort((a, b) => a.offset - b.offset);
    let end = 12 + 16 * ta.length;
    for (const t of sorted) {
      expect(t.offset % 4, t.tag).toBe(0);
      expect(t.offset, t.tag).toBeGreaterThanOrEqual(end); // 重ならない
      end = t.offset + t.length;
    }
    expect(end).toBeLessThanOrEqual(after.byteLength);
    expect(after.byteLength % 4).toBe(0);
    for (const t of tb) {
      if (t.tag === 'cmap' || t.tag === 'head') continue;
      const a = ta.find((x) => x.tag === t.tag)!;
      expect(Array.from(new Uint8Array(after, a.offset, a.length)), t.tag).toEqual(Array.from(new Uint8Array(before, t.offset, t.length)));
    }
    expect(ta.find((t) => t.tag === 'cmap')!.length).toBeGreaterThan(tb.find((t) => t.tag === 'cmap')!.length);
  });

  it('チェックサム: 各テーブルの checkSum が内容と一致し、ファイル全体の和が 0xB1B0AFBA (head.checkSumAdjustment)', () => {
    const after = appendCmapFormat14(baseFont(), MAPS);
    for (const t of readTables(after)) {
      const headAdj = t.tag === 'head' ? t.offset + 8 : -1;
      expect(sumWords(after, t.offset, t.length, headAdj), t.tag).toBe(t.checkSum);
    }
    expect(sumWords(after, 0, after.byteLength)).toBe(0xb1b0afba);
  });

  it('opentype.js で読み戻せる: Format 14 の組、通常の文字 (glyphIndexMap)、シェーピング (stringToGlyphs)', () => {
    const font = parseFontBuffer(appendCmapFormat14(baseFont(), MAPS));
    const vsl = (font.tables.cmap as { varSelectorList: Record<number, { nonDefaultUVS: { uvsMappings: Record<number, { glyphID: number }> } }> }).varSelectorList;
    expect(vsl[0xe0101]!.nonDefaultUVS.uvsMappings[0x8fbb]!.glyphID).toBe(2);
    expect(vsl[0xe0100]!.nonDefaultUVS.uvsMappings[0x8fbb]!.glyphID).toBe(1);
    expect(vsl[0xfe00]!.nonDefaultUVS.uvsMappings[0x20bb7]!.glyphID).toBe(3);
    expect(font.charToGlyph('辻').name).toBe('uni8FBB'); // 通常のマッピング (Format 4 / 12) は壊れていない
    expect(font.charToGlyph('𠮷').name).toBe('u20BB7');
    expect(font.stringToGlyphs('辻\u{E0101}').map((g) => g.name)).toEqual(['uni8FBB']);
    expect(font.stringToGlyphs('辻\u{E0100}').map((g) => g.name)).toEqual(['uni3042']);
  });

  it('すでに (0,5) があれば例外。cmap が無い・壊れた sfnt も例外', () => {
    const once = appendCmapFormat14(baseFont(), MAPS);
    expect(() => appendCmapFormat14(once, MAPS)).toThrow(/already/);
    expect(() => appendCmapFormat14(new ArrayBuffer(4), MAPS)).toThrow();
    const noCmap = baseFont().slice(0);
    const dv = new DataView(noCmap);
    const cmapRec = readTables(noCmap).findIndex((t) => t.tag === 'cmap');
    for (let k = 0; k < 4; k++) dv.setUint8(12 + 16 * cmapRec + k, 0x58); // タグを XXXX にして cmap を無くす
    expect(() => appendCmapFormat14(noCmap, MAPS)).toThrow(/no cmap/);
  });
});
