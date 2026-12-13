import { createCanvasForCodePoint, ligaKey, ligatureGlyphName, ligatureLabel } from '@rhizochroma/format';
import { describe, expect, it } from 'vitest';
import { buildFont } from './opentype';
import { projectWith } from './testUtil';

describe('buildFont: 合字の専用グリフ (liga:…) を含むプロジェクト (フォーマット 1.2.0)', () => {
  it('壊れず、通常の文字だけが書き出される (合字の書き出しは Step 6 の次の PR)', () => {
    const seq = [0x3088, 0x308a];
    const p = projectWith([0x3042]);
    p.canvases[ligaKey(seq)] = { ...createCanvasForCodePoint(0x41), glyphName: ligatureGlyphName(seq), unicode: null, label: ligatureLabel(seq) };
    p.ligatures = [{ sequence: seq, target: ligaKey(seq) }];
    const plain = buildFont(projectWith([0x3042]));
    const built = buildFont(p);
    expect(built.codePoints).toEqual(plain.codePoints);
    expect(built.font.numGlyphs).toBe(plain.font.numGlyphs);
  });
});

describe('buildFont: 異体字の専用グリフ (vs:…) を含むプロジェクト (フォーマット 1.4.0)', () => {
  it('描画の無い異体字は書き出されず (no-strokes)、通常の文字だけが書き出される', async () => {
    const { createVariationCanvas, variationKey } = await import('@rhizochroma/format');
    const p = projectWith([0x8fbb]);
    const key = variationKey(0x8fbb, 0xe0101);
    p.canvases[key] = createVariationCanvas(0x8fbb, 0xe0101);
    const plain = buildFont(projectWith([0x8fbb]));
    const built = buildFont(p);
    expect(built.codePoints).toEqual(plain.codePoints);
    expect(built.skipped).toContainEqual({ key, reason: 'no-strokes' });
    expect(built.variations).toEqual([]);
    expect(built.warnings).toEqual([]);
  });
});
