import { describe, expect, it } from 'vitest';
import { activeStrokes, createProject } from './schema';
import { parseProject, serializeProject } from './serializer';
import { ProjectStore } from './store';
import { rng, strokeInput } from './testUtil';

const TSUJI = 0x8fbb;
const newStore = () => {
  let t = 1_700_000_000_000;
  return new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => (t += 1000) });
};

describe('ProjectStore: 異体字 (vs:…)', () => {
  it('addVariation: 専用グリフ (unicode なし) を作る。送り幅の既定は基底文字の送り幅 (基底が無ければ 1 em)。描ける・Undo できる', () => {
    const s = newStore();
    expect(s.addVariation(TSUJI, 0xe0101)).toEqual({ ok: true, key: 'vs:U+8FBB+U+E0101', created: true });
    const c = s.getCanvas('vs:U+8FBB+U+E0101')!;
    expect(c).toMatchObject({ unicode: null, label: '辻 VS18', glyphName: 'uni8FBB_uE0101', advanceWidth: 1000, deletedAt: null });
    s.addStroke('vs:U+8FBB+U+E0101', strokeInput(rng(3)));
    expect(activeStrokes(s.getCanvas('vs:U+8FBB+U+E0101')!)).toHaveLength(1);
    expect(s.undo('vs:U+8FBB+U+E0101')).toBe(true);
    expect(activeStrokes(s.getCanvas('vs:U+8FBB+U+E0101')!)).toHaveLength(0);

    const key = s.ensureGlyph(0x20bb7);
    s.setAdvanceWidth(key, 720);
    expect(s.addVariation(0x20bb7, 0xfe00)).toEqual({ ok: true, key: 'vs:U+20BB7+U+FE00', created: true });
    expect(s.getCanvas('vs:U+20BB7+U+FE00')!.advanceWidth).toBe(720);
  });

  it('規則の配列は持たない (ligatures に影響しない)。基底の文字のキャンバスも作らない', () => {
    const s = newStore();
    s.addVariation(TSUJI, 0xe0101);
    expect(s.project.ligatures).toBeUndefined();
    expect(s.getCanvas('U+8FBB')).toBeUndefined();
  });

  it('同じ組があれば作らず exists (ゴミ箱に入っていれば戻す)', () => {
    const s = newStore();
    s.addVariation(TSUJI, 0xe0101);
    expect(s.addVariation(TSUJI, 0xe0101)).toEqual({ ok: false, reason: 'exists', key: 'vs:U+8FBB+U+E0101' });
    s.softDeleteGlyph('vs:U+8FBB+U+E0101');
    expect(s.addVariation(TSUJI, 0xe0101).ok).toBe(false);
    expect(s.getCanvas('vs:U+8FBB+U+E0101')!.deletedAt).toBeNull();
    expect(s.addVariation(TSUJI, 0xe0102).ok).toBe(true); // 選択子が違えば別
  });

  it('不正な組は拒否: 基底が選択子・サロゲート・範囲外、選択子でない', () => {
    const s = newStore();
    for (const [b, v] of [[0xfe00, 0xfe01], [0xd800, 0xfe00], [0x110000, 0xfe00], [TSUJI, 0x3042], [TSUJI, 0xe01f0]] as const) expect(s.addVariation(b, v), `${b} ${v}`).toEqual({ ok: false, reason: 'invalid' });
    expect(Object.keys(s.project.canvases)).toEqual(['.notdef']);
  });

  it('removeVariation: ゴミ箱へ (ストロークは残る)。復元できる。無いものは false', () => {
    const s = newStore();
    s.addVariation(TSUJI, 0xe0101);
    s.addStroke('vs:U+8FBB+U+E0101', strokeInput(rng(5)));
    expect(s.removeVariation(TSUJI, 0xe0101)).toBe(true);
    const c = s.getCanvas('vs:U+8FBB+U+E0101')!;
    expect(c.deletedAt).not.toBeNull();
    expect(activeStrokes(c)).toHaveLength(1);
    expect(s.removeVariation(TSUJI, 0xe0102)).toBe(false);
    expect(s.removeVariation(0xfe00, 0xfe01)).toBe(false);
    expect(s.restoreGlyph('vs:U+8FBB+U+E0101')).toBe(true);
    expect(s.getCanvas('vs:U+8FBB+U+E0101')!.deletedAt).toBeNull();
  });

  it('保存 → 読み込みの往復で、警告なしで保たれる', () => {
    const s = newStore();
    s.addVariation(TSUJI, 0xe0101);
    s.addVariation(TSUJI, 0xfe00);
    s.addStroke('vs:U+8FBB+U+E0101', strokeInput(rng(9)));
    const back = parseProject(serializeProject(s.project));
    expect(back.ok && back.warnings).toEqual([]);
    expect(back.ok && Object.keys(back.value.canvases).sort()).toEqual(['.notdef', 'vs:U+8FBB+U+E0101', 'vs:U+8FBB+U+FE00']);
    expect(back.ok && activeStrokes(back.value.canvases['vs:U+8FBB+U+E0101']!)).toHaveLength(1);
  });
});
