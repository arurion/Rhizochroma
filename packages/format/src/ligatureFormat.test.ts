import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, createCanvasForCodePoint, createProject, validateProject, type Canvas, type Project } from './schema';
import { parseProject, serializeProject } from './serializer';
import { MAX_LIGATURE_LENGTH, glyphKey, isLigaKey, isLigatureSequence, isValidCanvasKey, ligaKey, ligatureGlyphName, ligatureLabel, parseLigaKey } from './unicode';

const FI = [0x66, 0x69]; // f i
const YORI = [0x3088, 0x308a]; // よ り

/** 合字の専用グリフのキャンバス (unicode: null) */
function ligaCanvas(seq: number[]): Canvas {
  return { ...createCanvasForCodePoint(0x41), glyphName: ligatureGlyphName(seq), unicode: null, label: ligatureLabel(seq) };
}
const base = (): Project => createProject({ now: '2026-12-05T00:00:00Z' });
const json = (p: unknown): unknown => JSON.parse(JSON.stringify(p));

describe('合字のキー (liga:U+0066+U+0069)', () => {
  it('ligaKey / parseLigaKey は往復する。正規形だけを受理する', () => {
    expect(ligaKey(FI)).toBe('liga:U+0066+U+0069');
    expect(ligaKey([0x20bb7, 0x3042])).toBe('liga:U+20BB7+U+3042'); // 非 BMP も
    expect(parseLigaKey('liga:U+0066+U+0069')).toEqual(FI);
    expect(parseLigaKey(ligaKey([0x20bb7, 0x3042, 0x1f600]))).toEqual([0x20bb7, 0x3042, 0x1f600]);
    for (const bad of ['liga:', 'liga:U+0066', 'liga:U+0066+', 'liga:u+0066+u+0069', 'liga:U+66+U+69', 'liga:U+0066+U+D800', 'liga:U+0066+U+0069+', 'LIGA:U+0066+U+0069', 'liga:U+0066 +U+0069', 'liga:U+0066+U+110000', 'liga:0066+0069', 'U+0066', '.notdef']) {
      expect(parseLigaKey(bad), bad).toBeNull();
    }
  });

  it('構成文字は 2〜8 個の Unicode スカラ値', () => {
    expect(isLigatureSequence(FI)).toBe(true);
    expect(isLigatureSequence([0x66])).toBe(false);
    expect(isLigatureSequence([])).toBe(false);
    expect(isLigatureSequence(new Array(MAX_LIGATURE_LENGTH).fill(0x66))).toBe(true);
    expect(isLigatureSequence(new Array(MAX_LIGATURE_LENGTH + 1).fill(0x66))).toBe(false);
    expect(isLigatureSequence([0x66, 0xd800])).toBe(false);
    expect(isLigatureSequence([0x66, 1.5])).toBe(false);
    expect(isLigatureSequence('fi')).toBe(false);
    expect(() => ligaKey([0x66])).toThrow(RangeError);
  });

  it('キャンバスのキーとして有効 (isValidCanvasKey)。グリフ名・ラベルは構成文字から作る', () => {
    expect(isValidCanvasKey('liga:U+0066+U+0069')).toBe(true);
    expect(isValidCanvasKey('liga:U+0066')).toBe(false);
    expect(isLigaKey(glyphKey(0x3042))).toBe(false);
    expect(ligatureGlyphName(FI)).toBe('uni0066_uni0069');
    expect(ligatureGlyphName([0x20bb7, 0x3042])).toBe('u20BB7_uni3042');
    expect(ligatureLabel(YORI)).toBe('より');
  });
});

describe('formatVersion と自動移行 (合字は 1.2.0 から)', () => {
  it('新規プロジェクトは現在の版 (1.4.0)。ligatures は持たない', () => {
    expect(FORMAT_VERSION).toBe('1.4.0');
    expect(base().formatVersion).toBe('1.4.0');
    expect(base().ligatures).toBeUndefined();
  });

  it('1.0.x / 1.1.x / 1.2.x は ligatures 無しのまま読め、版が現在の版へ繰り上がる。それ以外のフィールドは保たれる', () => {
    for (const v of ['1.0.0', '1.0.7', '1.1.0', '1.2.0', '1.3.0']) {
      const p = json(base()) as Record<string, unknown>;
      p.formatVersion = v;
      const r = validateProject(p);
      expect(r.ok, v).toBe(true);
      if (!r.ok) continue;
      expect(r.value.formatVersion).toBe(FORMAT_VERSION);
      expect(r.value.ligatures).toBeUndefined();
      expect(r.value.metadata.title).toBe('Untitled Font');
      expect(Object.keys(r.value.canvases)).toEqual(['.notdef']);
    }
  });

  it('より新しい版 (1.5.0) はそのまま保つ (勝手に下げない)', () => {
    const p = json(base()) as Record<string, unknown>;
    p.formatVersion = '1.5.0';
    const r = validateProject(p);
    expect(r.ok && r.value.formatVersion).toBe('1.5.0');
  });
});

describe('ligatures の検証', () => {
  it('専用グリフ (liga:…) と既存の Unicode グリフ (よ + り → ゟ U+309F) の規則を保つ。往復しても同じ', () => {
    const p = base();
    p.canvases[ligaKey(FI)] = ligaCanvas(FI);
    p.canvases[glyphKey(0x309f)] = createCanvasForCodePoint(0x309f);
    p.ligatures = [
      { sequence: FI, target: ligaKey(FI) },
      { sequence: YORI, target: 'U+309F' },
    ];
    const r = validateProject(json(p));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings).toEqual([]);
    expect(r.value.ligatures).toEqual(p.ligatures);
    expect(r.value.canvases[ligaKey(FI)]!.unicode).toBeNull();
    const back = parseProject(serializeProject(r.value));
    expect(back.ok && back.value.ligatures).toEqual(p.ligatures);
  });

  it('専用グリフのキャンバスに unicode が入っていれば拒否する (キーと不整合)', () => {
    const p = base();
    p.canvases[ligaKey(FI)] = { ...ligaCanvas(FI), unicode: 0x66 };
    const r = validateProject(json(p));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toContain('unicode');
  });

  it('専用グリフがあるのに規則が無いときは、規則を補う (警告つき)', () => {
    const p = base();
    p.canvases[ligaKey(FI)] = ligaCanvas(FI);
    const r = validateProject(json(p));
    expect(r.ok && r.value.ligatures).toEqual([{ sequence: FI, target: ligaKey(FI) }]);
    expect(r.ok && r.warnings.join('\n')).toContain('was missing and has been added');
  });

  it('壊れた規則は捨てる (警告つき): 構成文字が不正 / 対象のグリフが無い / 対象が .notdef / 対象が別の合字 / 重複', () => {
    const p = base();
    p.canvases[ligaKey(FI)] = ligaCanvas(FI);
    p.canvases[glyphKey(0x309f)] = createCanvasForCodePoint(0x309f);
    p.ligatures = [
      { sequence: [0x66], target: 'U+309F' }, // 1 文字
      { sequence: [0x66, 0xd800], target: 'U+309F' }, // サロゲート
      { sequence: [0x3088, 0x308a], target: 'U+FFFF' }, // 対象のグリフが無い
      { sequence: [0x3088, 0x308a], target: '.notdef' },
      { sequence: [0x61, 0x62], target: ligaKey(FI) }, // 別の合字のグリフへ
      { sequence: FI, target: ligaKey(FI) }, // 正しい
      { sequence: FI, target: 'U+309F' }, // 同じ構成文字の重複 (先のものを残す)
      { sequence: FI, target: 'bogus' as string },
    ];
    const r = validateProject(json(p));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.ligatures).toEqual([{ sequence: FI, target: ligaKey(FI) }]);
    expect(r.warnings.filter((w) => w.startsWith('ligatures[')).length).toBe(7);
  });

  it('ligatures が配列でなければ捨てる。空配列は持たない', () => {
    const p = json(base()) as Record<string, unknown>;
    p.ligatures = 'x';
    const r = validateProject(p);
    expect(r.ok && r.value.ligatures).toBeUndefined();
    expect(r.ok && r.warnings.join('\n')).toContain('ligatures: must be an array');
    p.ligatures = [];
    const r2 = validateProject(p);
    expect(r2.ok && r2.value.ligatures).toBeUndefined();
  });
});
