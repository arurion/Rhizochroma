import { createVariationCanvas, glyphKey, ligaKey, ligatureGlyphName, ligatureLabel, variationKey, type Project } from '@rhizochroma/format';
import { describe, expect, it } from 'vitest';
import { buildFont, buildFontBuffer, parseFontBuffer } from './opentype';
import { projectWith } from './testUtil';
import { traceText } from './traceText';

const TSUJI = 0x8fbb;
/** 基底の文字の描画を複製した異体字のキャンバスを足す */
function addVs(p: Project, base: number, selector: number, from = base): string {
  const key = variationKey(base, selector);
  p.canvases[key] = { ...structuredClone(p.canvases[glyphKey(from)]!), ...createVariationCanvas(base, selector), variants: structuredClone(p.canvases[glyphKey(from)]!.variants), activeVariantId: p.canvases[glyphKey(from)]!.activeVariantId };
  return key;
}
const uvs = (font: ReturnType<typeof parseFontBuffer>) => (font.tables.cmap as { varSelectorList?: Record<number, { nonDefaultUVS: { uvsMappings: Record<number, { glyphID: number }> } }> }).varSelectorList;

describe('buildFont: 異体字 (cmap Format 14)', () => {
  it('専用グリフ (unicode なし・通常の cmap に入らない) を作り、(基底, 選択子) → グリフを Format 14 に入れる', () => {
    const p = projectWith([TSUJI, 0x3042]);
    const key = addVs(p, TSUJI, 0xe0101);
    const built = buildFont(p);
    expect(built.warnings).toEqual([]);
    expect(built.codePoints).toEqual([0x3042, TSUJI]); // 異体字のグリフは文字ではない
    expect(built.variations).toHaveLength(1);
    const font = parseFontBuffer(built.toArrayBuffer());
    const g = font.glyphs.get(uvs(font)![0xe0101]!.nonDefaultUVS.uvsMappings[TSUJI]!.glyphID);
    expect(g.name).toBe('uni8FBB_uE0101');
    expect(g.unicode).toBeUndefined();
    expect(built.variations[0]).toEqual({ base: TSUJI, selector: 0xe0101, glyph: g.index });
    expect(key).toBe('vs:U+8FBB+U+E0101');
    // 実際のシェーピング: 基底 + 選択子 → 異体字のグリフ。基底だけ → 通常のグリフ
    expect(font.stringToGlyphs('辻\u{E0101}').map((x) => x.name)).toEqual(['uni8FBB_uE0101']);
    expect(font.stringToGlyphs('辻').map((x) => x.name)).toEqual(['uni8FBB']);
  });

  it('これまでの経路 (font.toArrayBuffer()) は Format 14 を含まず、buildFontBuffer / toArrayBuffer() が含む', () => {
    const p = projectWith([TSUJI]);
    addVs(p, TSUJI, 0xfe00);
    const built = buildFont(p);
    expect(uvs(parseFontBuffer(built.font.toArrayBuffer()))).toBeUndefined();
    expect(uvs(parseFontBuffer(built.toArrayBuffer()))![0xfe00]).toBeDefined();
    expect(uvs(parseFontBuffer(buildFontBuffer(p)))![0xfe00]).toBeDefined();
  });

  it('SVS と IVS・複数の基底・非 BMP の基底。送り幅は異体字のキャンバスの値', () => {
    const p = projectWith([TSUJI, 0x20bb7, 0x3042]);
    addVs(p, TSUJI, 0xfe00);
    addVs(p, TSUJI, 0xe0100);
    addVs(p, TSUJI, 0xe01ef);
    addVs(p, 0x20bb7, 0xfe0f);
    addVs(p, 0x3042, 0xe0101);
    p.canvases[variationKey(TSUJI, 0xe0100)]!.advanceWidth = 640;
    const font = parseFontBuffer(buildFont(p).toArrayBuffer());
    const m = uvs(font)!;
    expect(Object.keys(m).map(Number).sort((a, b) => a - b)).toEqual([0xfe00, 0xfe0f, 0xe0100, 0xe0101, 0xe01ef]);
    expect(font.glyphs.get(m[0xe0100]!.nonDefaultUVS.uvsMappings[TSUJI]!.glyphID).advanceWidth).toBe(640);
    expect(font.glyphs.get(m[0xfe0f]!.nonDefaultUVS.uvsMappings[0x20bb7]!.glyphID).name).toBe('u20BB7_uniFE0F');
    expect(new Set(Object.values(m).flatMap((v) => Object.values(v.nonDefaultUVS.uvsMappings).map((x) => x.glyphID))).size).toBe(5); // それぞれ別のグリフ
  });

  it('ゴミ箱・描画なしは書き出さない (描画なしは includeEmpty なら書き出す)', () => {
    const p = projectWith([TSUJI]);
    const a = addVs(p, TSUJI, 0xe0100);
    const b = addVs(p, TSUJI, 0xe0101);
    const c = addVs(p, TSUJI, 0xfe00);
    p.canvases[a]!.deletedAt = 1;
    p.canvases[b]!.variants.forEach((v) => (v.strokes = []));
    const built = buildFont(p);
    expect(built.variations.map((v) => v.selector)).toEqual([0xfe00]);
    expect(built.skipped).toContainEqual({ key: a, reason: 'trashed' });
    expect(built.skipped).toContainEqual({ key: b, reason: 'no-strokes' });
    expect(buildFont(p, { includeEmpty: true }).variations.map((v) => v.selector)).toEqual([0xfe00, 0xe0101]); // 数値の昇順 (U+FE00 < U+E0101)
    expect(c).toBe('vs:U+8FBB+U+FE00');
  });

  it('基底の文字のグリフが無いときは警告する (異体字は使われないため)。組は書き出す', () => {
    const p = projectWith([0x3042]);
    addVs(p, TSUJI, 0xe0101, 0x3042); // 辻 は未作成
    const built = buildFont(p);
    expect(built.warnings).toHaveLength(1);
    expect(built.warnings[0]).toMatchObject({ code: 'variation-base-missing', sequence: [TSUJI, 0xe0101] });
    expect(built.warnings[0]!.message).toContain('「辻」');
    expect(built.warnings[0]!.message).toContain('VS18');
    expect(built.variations).toHaveLength(1);
  });

  it('異体字が無いプロジェクトは従来どおり: Format 14 を足さず、toArrayBuffer() は font.toArrayBuffer() と同じ内容', () => {
    const built = buildFont(projectWith([TSUJI]));
    expect(built.variations).toEqual([]);
    const a = new Uint8Array(built.toArrayBuffer());
    expect(a.length).toBeGreaterThan(0);
    expect(uvs(parseFontBuffer(built.toArrayBuffer()))).toBeUndefined();
  });

  it('合字・ヒンティング・フォントの設定・日本語の名前と併用できる (グリフ番号がずれない)', () => {
    const p = projectWith([0x3088, 0x308a, TSUJI]);
    const lk = ligaKey([0x3088, 0x308a]);
    p.canvases[lk] = { ...structuredClone(p.canvases[glyphKey(0x3088)]!), glyphName: ligatureGlyphName([0x3088, 0x308a]), unicode: null, label: ligatureLabel([0x3088, 0x308a]) };
    p.ligatures = [{ sequence: [0x3088, 0x308a], target: lk }];
    addVs(p, TSUJI, 0xe0101);
    p.metadata.title = 'プロジェクト32';
    p.metadata.font = { familyName: '手書き体', weightClass: 700, vendorId: 'RZ', designer: '手書 太郎' };
    const built = buildFont(p, { hinting: { ppem: 24 } });
    expect(built.warnings).toEqual([]);
    const font = parseFontBuffer(built.toArrayBuffer());
    expect(font.stringToGlyphs('辻\u{E0101}').map((g) => g.name)).toEqual(['uni8FBB_uE0101']);
    expect(font.substitution.getLigatures('liga', 'DFLT')).toHaveLength(1); // 合字の GSUB も残っている
    expect(font.charToGlyph('よ').name).toBe('uni3088');
    expect((font.names as unknown as { windows: Record<string, Record<string, string>> }).windows.fontFamily!.ja).toBe('手書き体');
    expect((font.tables.os2 as { usWeightClass: number }).usWeightClass).toBe(700);
  });
});

describe('traceText: 異体字', () => {
  it('基底 + 選択子は「異体字」、組が無い選択子は基底のグリフ (選択子は無視)、未登録の基底は .notdef', () => {
    const p = projectWith([TSUJI, 0x3042]);
    addVs(p, TSUJI, 0xe0101);
    const buf = buildFont(p).toArrayBuffer();
    expect(traceText(buf, '辻\u{E0101}')).toEqual([{ text: '辻\u{E0101}', glyphName: 'uni8FBB_uE0101', glyphIndex: expect.any(Number), kind: 'variation' }]);
    expect(traceText(buf, '辻\u{E0102}あ').map((x) => [x.text, x.kind, x.glyphName])).toEqual([['辻\u{E0102}', 'char', 'uni8FBB'], ['あ', 'char', 'uni3042']]);
    expect(traceText(buf, 'ん\u{E0101}').map((x) => [x.kind, x.glyphName])).toEqual([['notdef', '.notdef']]);
    expect(traceText(buf, '辻あ辻\u{E0101}').map((x) => x.kind)).toEqual(['char', 'char', 'variation']);
  });
});
