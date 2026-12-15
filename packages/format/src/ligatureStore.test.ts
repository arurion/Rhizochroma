import { describe, expect, it } from 'vitest';
import { activeStrokes, createProject } from './schema';
import { parseProject, serializeProject } from './serializer';
import { MAX_ADVANCE_WIDTH, ProjectStore } from './store';
import { rng, strokeInput } from './testUtil';
import { ligaKey, ligatureGlyphName } from './unicode';

const YORI = [0x3088, 0x308a];
const newStore = () => {
  let t = 1_700_000_000_000;
  return new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => (t += 1000) });
};

describe('ProjectStore: 合字', () => {
  it('専用グリフの合字: キャンバス (unicode なし) と規則ができ、ふつうの文字と同じく描ける・Undo できる', () => {
    const s = newStore();
    const r = s.addLigature(YORI);
    expect(r).toEqual({ ok: true, key: 'liga:U+3088+U+308A', created: true });
    const c = s.getCanvas('liga:U+3088+U+308A')!;
    expect(c.unicode).toBeNull();
    expect(c.label).toBe('より');
    expect(c.glyphName).toBe('uni3088_uni308A');
    expect(c.advanceWidth).toBe(1000);
    expect(s.ligatures).toEqual([{ sequence: YORI, target: 'liga:U+3088+U+308A' }]);
    const stroke = s.addStroke('liga:U+3088+U+308A', strokeInput(rng(3)));
    expect(activeStrokes(s.getCanvas('liga:U+3088+U+308A')!)).toHaveLength(1);
    expect(s.undo('liga:U+3088+U+308A')).toBe(true);
    expect(activeStrokes(s.getCanvas('liga:U+3088+U+308A')!)).toHaveLength(0);
    expect(stroke.id).toBeGreaterThan(0);
  });

  it('既存の Unicode グリフへの置換: より → ゟ (U+309F)。無ければそのグリフも作る。あれば作らない', () => {
    const s = newStore();
    const r = s.addLigature(YORI, 0x309f);
    expect(r).toEqual({ ok: true, key: 'U+309F', created: true });
    expect(s.getCanvas('U+309F')!.unicode).toBe(0x309f);
    expect(s.getCanvas(ligaKey(YORI))).toBeUndefined(); // 専用グリフは作らない
    expect(s.ligatures).toEqual([{ sequence: YORI, target: 'U+309F' }]);
    const s2 = newStore();
    s2.ensureGlyph(0x309f);
    expect(s2.addLigature(YORI, 0x309f)).toEqual({ ok: true, key: 'U+309F', created: false });
  });

  it('同じ構成文字の合字が既にあれば作らず、その置換先を返す (ゴミ箱に入っていれば戻す)', () => {
    const s = newStore();
    s.addLigature(YORI);
    expect(s.addLigature(YORI)).toEqual({ ok: false, reason: 'exists', key: 'liga:U+3088+U+308A' });
    expect(s.addLigature(YORI, 0x309f)).toEqual({ ok: false, reason: 'exists', key: 'liga:U+3088+U+308A' }); // 置換先違いでも重複扱い
    expect(s.ligatures).toHaveLength(1);
    expect(s.getCanvas('U+309F')).toBeUndefined();
    s.softDeleteGlyph('liga:U+3088+U+308A');
    expect(s.addLigature(YORI).ok).toBe(false);
    expect(s.getCanvas('liga:U+3088+U+308A')!.deletedAt).toBeNull(); // 戻った
  });

  it('不正な入力は拒否: 1 文字・25 文字・サロゲート・置換先が不正', () => {
    const s = newStore();
    expect(s.addLigature([0x66])).toEqual({ ok: false, reason: 'invalid' });
    expect(s.addLigature(new Array(25).fill(0x66))).toEqual({ ok: false, reason: 'invalid' });
    expect(s.addLigature([0x66, 0xd800])).toEqual({ ok: false, reason: 'invalid' });
    expect(s.addLigature(YORI, 0xd800)).toEqual({ ok: false, reason: 'invalid' });
    expect(s.ligatures).toEqual([]);
    expect(s.project.ligatures).toBeUndefined();
  });

  it('構成文字は 24 個まで (ZWJ で連結した長い絵文字列も可)。長い合字のグリフ名は 63 文字以内の短い名前になる', () => {
    const s = newStore();
    const long = Array.from({ length: 24 }, (_, i) => 0x4e00 + i);
    const r = s.addLigature(long);
    expect(r.ok).toBe(true);
    const c = s.getCanvas(ligaKey(long))!;
    expect(c.glyphName).toMatch(/^liga_[0-9A-F]{8}$/);
    expect(ligatureGlyphName(long)).toBe(c.glyphName); // 同じ入力なら同じ名前
    expect(ligatureGlyphName(long.map((x) => x + 1))).not.toBe(c.glyphName);
    expect(ligatureGlyphName([0x3088, 0x308a])).toBe('uni3088_uni308A'); // 短いものは従来どおり
    const family = [0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467, 0x200d, 0x1f466]; // 👨‍👩‍👧‍👦 (7 個)
    expect(s.addLigature(family).ok).toBe(true);
    expect(ligatureGlyphName(family).length).toBeLessThanOrEqual(63);
  });

  it('removeLigature (専用グリフ): 規則を外し、グリフはゴミ箱へ (ストロークは残る)。復元すると規則も戻る', () => {
    const s = newStore();
    s.addLigature(YORI);
    s.addStroke('liga:U+3088+U+308A', strokeInput(rng(5)));
    expect(s.removeLigature(YORI)).toBe(true);
    expect(s.ligatures).toEqual([]);
    expect(s.project.ligatures).toBeUndefined(); // 空のときはフィールドごと持たない
    const c = s.getCanvas('liga:U+3088+U+308A')!;
    expect(c.deletedAt).not.toBeNull();
    expect(activeStrokes(c)).toHaveLength(1);
    expect(s.removeLigature(YORI)).toBe(false);
    expect(s.restoreGlyph('liga:U+3088+U+308A')).toBe(true);
    expect(s.ligatures).toEqual([{ sequence: YORI, target: 'liga:U+3088+U+308A' }]);
  });

  it('removeLigature (既存グリフへの置換): 規則だけ外し、そのグリフは残る', () => {
    const s = newStore();
    s.addLigature(YORI, 0x309f);
    expect(s.removeLigature(YORI)).toBe(true);
    expect(s.getCanvas('U+309F')!.deletedAt).toBeNull();
    expect(s.ligatures).toEqual([]);
  });

  it('置換先のグリフを完全に削除すると、それを指す規則も外れる', () => {
    const s = newStore();
    s.addLigature(YORI, 0x309f);
    s.addLigature([0x61, 0x62]);
    s.softDeleteGlyph('U+309F');
    expect(s.ligatures).toHaveLength(2); // ゴミ箱のあいだは規則を残す (書き出しで警告される)
    expect(s.purgeGlyph('U+309F')).toBe(true);
    expect(s.ligatures).toEqual([{ sequence: [0x61, 0x62], target: 'liga:U+0061+U+0062' }]);
  });

  it('保存 → 読み込みの往復で、規則もグリフも警告なしで保たれる', () => {
    const s = newStore();
    s.addLigature(YORI);
    s.addLigature([0x66, 0x69], 0x20bb7);
    s.addStroke('liga:U+3088+U+308A', strokeInput(rng(9)));
    const back = parseProject(serializeProject(s.project));
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.warnings).toEqual([]);
    expect(back.value.ligatures).toEqual(s.ligatures);
    expect(activeStrokes(back.value.canvases['liga:U+3088+U+308A']!)).toHaveLength(1);
  });
});

describe('ProjectStore: 送り幅 (advanceWidth)', () => {
  it('整数に丸めて 0〜MAX_ADVANCE_WIDTH に収める。変わらない・存在しない・非有限は false。購読者へ通知する', () => {
    const s = newStore();
    const key = s.ensureGlyph(0x3042);
    const reasons: string[] = [];
    s.subscribe((_p, r) => reasons.push(r));
    expect(s.setAdvanceWidth(key, 640.6)).toBe(true);
    expect(s.getCanvas(key)!.advanceWidth).toBe(641);
    expect(reasons).toContain('setAdvanceWidth');
    expect(s.setAdvanceWidth(key, 641)).toBe(false); // 変わらない
    expect(s.setAdvanceWidth(key, -50)).toBe(true);
    expect(s.getCanvas(key)!.advanceWidth).toBe(0);
    expect(s.setAdvanceWidth(key, 99999)).toBe(true);
    expect(s.getCanvas(key)!.advanceWidth).toBe(MAX_ADVANCE_WIDTH);
    expect(MAX_ADVANCE_WIDTH).toBe(8000); // ﷽・楔形文字・大型の合字まで
    expect(s.setAdvanceWidth(key, 7500)).toBe(true);
    expect(s.getCanvas(key)!.advanceWidth).toBe(7500);
    expect(s.setAdvanceWidth(key, Number.NaN)).toBe(false);
    expect(s.setAdvanceWidth('U+FFFF', 500)).toBe(false);
  });

  it('保存 → 読み込みで保たれる (合字の専用グリフも)', () => {
    const s = newStore();
    const key = s.ensureGlyph(0x3042);
    s.setAdvanceWidth(key, 720);
    s.addLigature(YORI);
    s.setAdvanceWidth('liga:U+3088+U+308A', 1850);
    const back = parseProject(serializeProject(s.project));
    expect(back.ok && back.value.canvases[key]!.advanceWidth).toBe(720);
    expect(back.ok && back.value.canvases['liga:U+3088+U+308A']!.advanceWidth).toBe(1850);
  });
});
