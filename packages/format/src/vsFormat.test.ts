import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, createProject, createVariationCanvas, validateProject, type Project } from './schema';
import { parseProject, serializeProject } from './serializer';
import { glyphKey, isValidCanvasKey, isVariationKey, isVariationSequence, parseVariationKey, variationGlyphName, variationKey, variationLabel, variationSelectorFromNumber, variationSelectorKind, variationSelectorNumber } from './unicode';

const TSUJI = 0x8fbb; // 辻
const base = (): Project => createProject({ now: '2026-12-05T00:00:00Z' });
const json = (p: unknown): unknown => JSON.parse(JSON.stringify(p));

describe('異体字の選択子 (SVS / IVS)', () => {
  it('SVS = U+FE00..U+FE0F (VS1〜16)、IVS = U+E0100..U+E01EF (VS17〜256)。境界とその外', () => {
    expect([0xfe00, 0xfe0f].map(variationSelectorKind)).toEqual(['svs', 'svs']);
    expect([0xe0100, 0xe01ef].map(variationSelectorKind)).toEqual(['ivs', 'ivs']);
    for (const cp of [0xfdff, 0xfe10, 0xe00ff, 0xe01f0, 0x3042, 0x1f600, -1, 1.5, Number.NaN]) expect(variationSelectorKind(cp), String(cp)).toBeNull();
  });
  it('選択子の番号 VS1〜VS256 と相互変換できる', () => {
    expect(variationSelectorNumber(0xfe00)).toBe(1);
    expect(variationSelectorNumber(0xfe0f)).toBe(16);
    expect(variationSelectorNumber(0xe0100)).toBe(17);
    expect(variationSelectorNumber(0xe01ef)).toBe(256);
    expect(variationSelectorNumber(0x3042)).toBeNull();
    for (let n = 1; n <= 256; n++) expect(variationSelectorNumber(variationSelectorFromNumber(n)!)).toBe(n);
    for (const n of [0, 257, -1, 1.5, Number.NaN]) expect(variationSelectorFromNumber(n)).toBeNull();
  });
  it('異体字シーケンスとして有効な組: 基底は選択子自身でも単独サロゲートでもない', () => {
    expect(isVariationSequence(TSUJI, 0xe0101)).toBe(true);
    expect(isVariationSequence(0x41, 0xfe00)).toBe(true); // SVS は ASCII の基底でも形としては有効
    expect(isVariationSequence(0x10ffff, 0xe01ef)).toBe(true);
    expect(isVariationSequence(0xfe00, 0xfe01)).toBe(false); // 基底が選択子
    expect(isVariationSequence(0xe0100, 0xe0101)).toBe(false);
    expect(isVariationSequence(0xd800, 0xfe00)).toBe(false);
    expect(isVariationSequence(0x110000, 0xfe00)).toBe(false);
    expect(isVariationSequence(TSUJI, 0x3042)).toBe(false); // 選択子でない
    expect(isVariationSequence('a', 0xfe00)).toBe(false);
  });
});

describe('異体字のキー (vs:U+8FBB+U+E0101)', () => {
  it('variationKey / parseVariationKey は往復する。名前とラベルは基底と選択子から作る', () => {
    expect(variationKey(TSUJI, 0xe0101)).toBe('vs:U+8FBB+U+E0101');
    expect(variationKey(0x20bb7, 0xfe00)).toBe('vs:U+20BB7+U+FE00'); // 非 BMP の基底
    expect(parseVariationKey('vs:U+8FBB+U+E0101')).toEqual({ base: TSUJI, selector: 0xe0101 });
    expect(parseVariationKey(variationKey(0x20bb7, 0xfe0f))).toEqual({ base: 0x20bb7, selector: 0xfe0f });
    expect(variationGlyphName(TSUJI, 0xe0101)).toBe('uni8FBB_uE0101');
    expect(variationGlyphName(TSUJI, 0xfe00)).toBe('uni8FBB_uniFE00');
    expect(variationLabel(TSUJI, 0xe0101)).toBe('辻 VS18');
    expect(variationLabel(TSUJI, 0xfe00)).toBe('辻 VS1');
  });
  it('正規形だけを受理する: 小文字・桁・個数・選択子でない・基底が選択子・不正な値・別の接頭辞', () => {
    for (const bad of ['vs:', 'vs:U+8FBB', 'vs:U+8FBB+U+E0101+U+E0102', 'vs:u+8fbb+u+e0101', 'vs:U+8fbb+U+E0101', 'vs:U+8FBB+U+e0101', 'vs:U+8FBB+U+3042', 'vs:U+FE00+U+FE01', 'vs:U+D800+U+FE00', 'vs:U+8FBB+U+E01F0', 'vs:U+8FBB +U+E0101', 'VS:U+8FBB+U+E0101', 'vs:U+08FBB+U+E0101', 'vs:U+8FBB+E0101', 'liga:U+8FBB+U+E0101', 'U+8FBB', '.notdef', '']) {
      expect(parseVariationKey(bad), bad).toBeNull();
    }
    expect(() => variationKey(TSUJI, 0x3042)).toThrow(RangeError);
    expect(() => variationGlyphName(0xfe00, 0xfe01)).toThrow(RangeError);
  });
  it('キャンバスのキーとして有効 (isValidCanvasKey)。通常・合字のキーとは区別される', () => {
    expect(isValidCanvasKey('vs:U+8FBB+U+E0101')).toBe(true);
    expect(isValidCanvasKey('vs:U+8FBB+U+3042')).toBe(false);
    expect(isVariationKey('vs:U+8FBB+U+E0101')).toBe(true);
    expect(isVariationKey(glyphKey(TSUJI))).toBe(false);
    expect(isVariationKey('liga:U+3088+U+308A')).toBe(false);
  });
});

describe('フォーマット 1.4.0 と異体字のキャンバス', () => {
  it('createVariationCanvas: unicode なし、グリフ名・ラベル・送り幅 1 em', () => {
    const c = createVariationCanvas(TSUJI, 0xe0101, 7);
    expect(c).toMatchObject({ unicode: null, glyphName: 'uni8FBB_uE0101', label: '辻 VS18', advanceWidth: 1000, deletedAt: null, activeVariantId: 7 });
    expect(c.variants).toHaveLength(1);
  });

  it('1.0〜1.3 は異体字なしのまま読め、版が 1.4.0 になる', () => {
    for (const v of ['1.0.0', '1.1.0', '1.2.0', '1.3.0']) {
      const p = json(base()) as Record<string, unknown>;
      p.formatVersion = v;
      const r = validateProject(p);
      expect(r.ok && r.value.formatVersion, v).toBe(FORMAT_VERSION);
    }
    expect(FORMAT_VERSION).toBe('1.4.0');
  });

  it('異体字のキャンバスを読み書きできる (往復しても同じ。警告なし)', () => {
    const p = base();
    p.canvases[variationKey(TSUJI, 0xe0101)] = createVariationCanvas(TSUJI, 0xe0101);
    p.canvases[variationKey(TSUJI, 0xfe00)] = createVariationCanvas(TSUJI, 0xfe00);
    const r = parseProject(serializeProject(p));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings).toEqual([]);
    expect(Object.keys(r.value.canvases).sort()).toEqual(['.notdef', 'vs:U+8FBB+U+E0101', 'vs:U+8FBB+U+FE00']);
    expect(r.value.canvases['vs:U+8FBB+U+E0101']!.unicode).toBeNull();
  });

  it('グリフ名・ラベルが無ければ、キーから補う', () => {
    const p = json(base()) as { canvases: Record<string, Record<string, unknown>> };
    const c = json(createVariationCanvas(TSUJI, 0xe0101)) as Record<string, unknown>;
    delete c.glyphName;
    delete c.label;
    p.canvases['vs:U+8FBB+U+E0101'] = c;
    const r = validateProject(p);
    expect(r.ok && r.value.canvases['vs:U+8FBB+U+E0101']).toMatchObject({ glyphName: 'uni8FBB_uE0101', label: '辻 VS18' });
  });

  it('unicode が入っている・キーが不正な異体字キャンバスは拒否する', () => {
    const p = base();
    p.canvases['vs:U+8FBB+U+E0101'] = { ...createVariationCanvas(TSUJI, 0xe0101), unicode: TSUJI };
    const r = validateProject(json(p));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toContain('unicode');
    const q = base();
    q.canvases['vs:U+8FBB+U+3042'] = createVariationCanvas(TSUJI, 0xe0101); // 選択子でない
    expect(validateProject(json(q)).ok).toBe(false);
  });
});
