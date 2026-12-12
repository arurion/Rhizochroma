import { createCanvasForCodePoint, glyphKey, ligaKey, ligatureGlyphName, ligatureLabel, type Project } from '@rhizochroma/format';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LIGATURE_SCRIPTS, buildFont, parseFontBuffer } from './opentype';
import { projectWith } from './testUtil';

/** key のキャンバスを、既存の文字 (描画つき) から複製して作る */
function addLigaCanvas(p: Project, seq: number[], from = seq[0]!): string {
  const key = ligaKey(seq);
  const src = p.canvases[glyphKey(from)]!;
  p.canvases[key] = { ...structuredClone(src), glyphName: ligatureGlyphName(seq), unicode: null, label: ligatureLabel(seq) };
  return key;
}
const read = (p: Project, opts = {}) => {
  const built = buildFont(p, opts);
  return { built, font: parseFontBuffer(built.font.toArrayBuffer()) };
};
type Font = ReturnType<typeof parseFontBuffer>;
/**
 * GSUB LookupType 4 の適用 (OpenType の規則どおり): 先頭グリフが一致する合字の集合を登録順に走査し、
 * 最初に最後まで一致したものを採用する。opentype.js 自身のシェーパーはラテン文字など一部のスクリプトにしか
 * liga を適用しないので、かな・非 BMP の検証はこの関数で行う (実ブラウザの HarfBuzz は全スクリプトに適用する)。
 */
function shape(font: Font, text: string, script = 'DFLT'): string[] {
  const lig = font.substitution.getLigatures('liga', script);
  const glyphs = Array.from(text, (ch) => font.charToGlyph(ch).index);
  const out: number[] = [];
  for (let i = 0; i < glyphs.length; ) {
    const hit = lig.find((l) => l.sub.every((g, k) => glyphs[i + k] === g));
    if (hit) {
      out.push(hit.by);
      i += hit.sub.length;
    } else out.push(glyphs[i++]!);
  }
  return out.map((g) => font.glyphs.get(g).name);
}
const names = shape;

const YO = 0x3088; // よ
const RI = 0x308a; // り

describe('buildFont: 合字 (GSUB LookupType 4 / liga)', () => {
  it('専用の合字グリフ: 「より」→ 1 グリフ。cmap には入らず、読み戻しても GSUB の liga が残る', () => {
    const p = projectWith([YO, RI]);
    const key = addLigaCanvas(p, [YO, RI]);
    p.ligatures = [{ sequence: [YO, RI], target: key }];
    const { built, font } = read(p);
    expect(built.warnings).toEqual([]);
    expect(built.ligatures).toHaveLength(1);
    expect(built.codePoints).toEqual([YO, RI]); // 合字のグリフは文字ではない
    const yo = font.charToGlyph('よ').index;
    const ri = font.charToGlyph('り').index;
    const lig = font.substitution.getLigatures('liga', 'DFLT');
    expect(lig).toEqual([{ sub: [yo, ri], by: built.ligatures[0]!.glyph }]);
    const g = font.glyphs.get(lig[0]!.by);
    expect(g.name).toBe('uni3088_uni308A');
    expect(g.unicode).toBeUndefined();
    // 実際のシェーピング: 「より」は 1 グリフになり、「より」以外は変わらない
    expect(names(font, 'より')).toEqual(['uni3088_uni308A']);
    expect(names(font, 'よ')).toEqual(['uni3088']);
    expect(names(font, 'りよ')).toEqual(['uni308A', 'uni3088']);
    expect(names(font, 'よりより')).toEqual(['uni3088_uni308A', 'uni3088_uni308A']);
  });

  it('既存の Unicode グリフへの置換: 「より」→ 既存の「ゟ」(U+309F)。専用グリフは作らない', () => {
    const p = projectWith([YO, RI, 0x309f]);
    p.ligatures = [{ sequence: [YO, RI], target: 'U+309F' }];
    const { built, font } = read(p);
    expect(built.warnings).toEqual([]);
    expect(font.numGlyphs).toBe(1 + 3); // .notdef + 3 文字 (合字用の余分なグリフは無い)
    expect(names(font, 'より')).toEqual(['uni309F']);
    expect(font.charToGlyph('ゟ').index).toBe(built.ligatures[0]!.glyph);
    expect(names(font, 'ゟ')).toEqual(['uni309F']); // 直接入力しても同じグリフ
  });

  it('最長一致: 規則を短い順に渡しても、長い合字が先に登録され、短い合字に隠されない', () => {
    const A = 0x61;
    const B = 0x62;
    const C = 0x63;
    const p = projectWith([A, B, C, 0x58, 0x59, 0x5a]); // X, Y, Z は置換先
    p.ligatures = [
      { sequence: [A, B], target: 'U+0058' }, // ab → X
      { sequence: [A], target: 'U+0059' } as never, // (不正: 検証前の生データ想定。無視される)
      { sequence: [A, B, C], target: 'U+0059' }, // abc → Y
      { sequence: [B, C], target: 'U+005A' }, // bc → Z
    ];
    const { built, font } = read(p);
    expect(built.ligatures.map((l) => l.sequence.length)).toEqual([3, 2, 2]);
    expect(names(font, 'abc')).toEqual(['uni0059']); // abc → Y (ab → X ではない)
    expect(font.stringToGlyphs('abc').map((g) => g.name)).toEqual(['uni0059']); // opentype.js の実シェーパーでも同じ
    expect(names(font, 'ab')).toEqual(['uni0058']);
    expect(names(font, 'abz')).toEqual(['uni0058', '.notdef']); // ab → X のあとに、グリフの無い z
    expect(names(font, 'bc')).toEqual(['uni005A']);
    const lig = font.substitution.getLigatures('liga', 'DFLT');
    const abc = lig.findIndex((l) => l.sub.length === 3);
    const ab = lig.findIndex((l) => l.sub.length === 2 && l.sub[0] === lig[abc]!.sub[0]);
    expect(abc).toBeGreaterThanOrEqual(0);
    expect(abc).toBeLessThan(ab); // 同じ先頭文字では長い方が先
  });

  it('非 BMP の構成文字 (𠮷あ) も合字にできる (グリフ名 u20BB7_uni3042)', () => {
    const p = projectWith([0x20bb7, 0x3042]);
    const key = addLigaCanvas(p, [0x20bb7, 0x3042]);
    p.ligatures = [{ sequence: [0x20bb7, 0x3042], target: key }];
    const { built, font } = read(p);
    expect(built.warnings).toEqual([]);
    expect(names(font, '𠮷あ')).toEqual(['u20BB7_uni3042']);
    expect(names(font, '𠮷')).toEqual(['u20BB7']);
  });

  it('構成文字のグリフが未作成・空なら、その規則は書き出さず警告する (GSUB も作らない)', () => {
    const p = projectWith([YO]); // り が無い
    const key = addLigaCanvas(p, [YO, RI]);
    p.ligatures = [{ sequence: [YO, RI], target: key }];
    const { built, font } = read(p);
    expect(built.ligatures).toEqual([]);
    expect(built.warnings).toHaveLength(1);
    expect(built.warnings[0]!.code).toBe('ligature-component-missing');
    expect(built.warnings[0]!.message).toContain('「り」');
    expect(font.tables.gsub).toBeUndefined();
    expect(names(font, 'より')).toEqual(['uni3088', '.notdef']);
  });

  it('includeEmpty なら、空の構成文字のグリフも書き出されるので規則は有効', () => {
    const p = projectWith([YO, RI]);
    for (const key of [glyphKey(RI)]) for (const v of p.canvases[key]!.variants) v.strokes = []; // り を空に
    const key = addLigaCanvas(p, [YO, RI]);
    p.ligatures = [{ sequence: [YO, RI], target: key }];
    expect(read(p).built.warnings[0]?.code).toBe('ligature-component-missing');
    const inc = read(p, { includeEmpty: true });
    expect(inc.built.warnings).toEqual([]);
    expect(inc.built.ligatures).toHaveLength(1);
  });

  it('置換先が空・ゴミ箱・存在しない規則は、書き出さず警告する', () => {
    const p = projectWith([YO, RI, 0x3042]);
    p.ligatures = [{ sequence: [YO, RI], target: 'U+309F' }]; // ゟ のキャンバスが無い
    expect(read(p).built.warnings.map((w) => w.code)).toEqual(['ligature-target-missing']);
    const key = addLigaCanvas(p, [YO, RI]);
    p.ligatures = [{ sequence: [YO, RI], target: key }];
    p.canvases[key]!.deletedAt = 1;
    const r = read(p);
    expect(r.built.skipped).toContainEqual({ key, reason: 'trashed' });
    expect(r.built.warnings.map((w) => w.code)).toEqual(['ligature-target-missing']);
    expect(r.built.ligatures).toEqual([]);
    p.canvases[key]!.deletedAt = null;
    p.canvases[key]!.variants.forEach((v) => (v.strokes = []));
    expect(read(p).built.skipped).toContainEqual({ key, reason: 'no-strokes' });
  });

  it('規則の無い専用グリフ (保険): 構成文字から規則を補って書き出す', () => {
    const p = projectWith([YO, RI]);
    addLigaCanvas(p, [YO, RI]);
    const { built, font } = read(p);
    expect(built.ligatures).toHaveLength(1);
    expect(names(font, 'より')).toEqual(['uni3088_uni308A']);
  });

  it('スクリプト: 既定は DFLT / latn / kana / hani。ligatureScripts で変えられる', () => {
    const p = projectWith([YO, RI]);
    const key = addLigaCanvas(p, [YO, RI]);
    p.ligatures = [{ sequence: [YO, RI], target: key }];
    const { font } = read(p);
    for (const s of DEFAULT_LIGATURE_SCRIPTS) expect(font.substitution.getLigatures('liga', s), s).toHaveLength(1);
    const only = read(p, { ligatureScripts: ['kana'] }).font;
    expect(only.substitution.getLigatures('liga', 'kana')).toHaveLength(1);
    expect(only.substitution.getLigatures('liga', 'latn')).toEqual([]);
  });

  it('合字が無いプロジェクトは従来どおり: GSUB を作らず、ligatures / warnings は空', () => {
    const { built, font } = read(projectWith([YO, RI]));
    expect(built.ligatures).toEqual([]);
    expect(built.warnings).toEqual([]);
    expect(font.tables.gsub).toBeUndefined();
  });

  it('ヒンティングと併用しても合字グリフが書き出される', () => {
    const p = projectWith([YO, RI]);
    const key = addLigaCanvas(p, [YO, RI]);
    p.ligatures = [{ sequence: [YO, RI], target: key }];
    const { font } = read(p, { hinting: { ppem: 24 } });
    expect(names(font, 'より')).toEqual(['uni3088_uni308A']);
  });

  it('合字グリフの advanceWidth は、そのキャンバスの値で書き出される', () => {
    const p = projectWith([YO, RI]);
    const key = addLigaCanvas(p, [YO, RI]);
    p.canvases[key]!.advanceWidth = 1500;
    p.ligatures = [{ sequence: [YO, RI], target: key }];
    const { built, font } = read(p);
    expect(font.glyphs.get(built.ligatures[0]!.glyph).advanceWidth).toBe(1500);
    void createCanvasForCodePoint;
  });
});

describe('buildFont: 送り幅 (advanceWidth)', () => {
  it('文字ごとの送り幅が .otf の advanceWidth になる (読み戻しでも同じ)', () => {
    const p = projectWith([YO, RI]);
    p.canvases[glyphKey(YO)]!.advanceWidth = 720;
    p.canvases[glyphKey(RI)]!.advanceWidth = 1340;
    const { font } = read(p);
    expect(font.charToGlyph('よ').advanceWidth).toBe(720);
    expect(font.charToGlyph('り').advanceWidth).toBe(1340);
  });
});
