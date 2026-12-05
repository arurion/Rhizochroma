import { BUILTIN_DEFAULTS, PRESET_NAMES } from '@rhizochroma/core';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRESET_IDS,
  FIRST_CUSTOM_ID,
  MAX_PRESET_NAME_LENGTH,
  builtinPresets,
  customPresets,
  deletePresetById,
  findPresetByName,
  mergeImportedPresets,
  normalizeLibrary,
  overwritePreset,
  presetToStrokeOptions,
  presetUniqueIds,
  sanitizeDraft,
  savePresetAs,
  upsertCustomPreset,
  validatePresetName,
  type PenPreset,
} from './presets';
import { rng } from './testUtil';

const draft = (name: string, over: object = {}) => ({ name, model: 'Meteor' as const, baseWidth: 8, smoothing: 4, ...over });

function randomLibrary(rand: () => number): PenPreset[] {
  let lib: PenPreset[] = builtinPresets();
  const n = Math.floor(rand() * 6);
  for (let i = 0; i < n; i++) {
    const r = savePresetAs(lib, draft(`My ${i}`, { baseWidth: 1 + Math.floor(rand() * 40) }));
    if (r.ok) lib = r.library;
  }
  return lib;
}

describe('presets: 標準プリセット', () => {
  it('標準 4 種 (Velvet / Rococo / Meteor / Cobalt) が確定済み初期係数で用意される', () => {
    const b = builtinPresets();
    expect(b.map((p) => p.name)).toEqual(['Velvet', 'Rococo', 'Meteor', 'Cobalt']);
    expect(b.every((p) => p.isBuiltin)).toBe(true);
    expect(presetUniqueIds(b)).toBe(true);
    for (const p of b) {
      expect(p.id).toBe(BUILTIN_PRESET_IDS[p.name as keyof typeof BUILTIN_PRESET_IDS]);
      expect(p.baseWidth).toBe(BUILTIN_DEFAULTS[p.model].baseWidth);
      expect(p.dynamics).toEqual(BUILTIN_DEFAULTS[p.model].dynamics);
    }
    expect(PRESET_NAMES.length).toBe(4);
  });

  it('Lean 定理11: どんな ID を指定して削除しても標準プリセットは残る', () => {
    const rand = rng(31);
    for (let i = 0; i < 100; i++) {
      const lib = randomLibrary(rand);
      const tid = Math.floor(rand() * 1010);
      const out = deletePresetById(lib, tid);
      for (const b of builtinPresets()) expect(out.some((p) => p.id === b.id && p.isBuiltin)).toBe(true);
      for (const p of out) expect(lib).toContain(p); // 部分集合
    }
    // 標準の ID を直接狙っても消えない
    expect(deletePresetById(builtinPresets(), 1)).toHaveLength(4);
  });

  it('Lean 定理12: 削除は ID 一意性を保存する', () => {
    const rand = rng(32);
    for (let i = 0; i < 100; i++) {
      const lib = randomLibrary(rand);
      expect(presetUniqueIds(deletePresetById(lib, FIRST_CUSTOM_ID + Math.floor(rand() * 8)))).toBe(true);
    }
  });

  it('Lean 定理13: upsert は標準プリセットを壊さない (標準と同じ ID でも無視)', () => {
    const rand = rng(33);
    for (let i = 0; i < 100; i++) {
      const lib = randomLibrary(rand);
      const evil: PenPreset = { ...builtinPresets()[0]!, name: 'Hacked', baseWidth: 99, isBuiltin: false };
      const out = upsertCustomPreset(lib, evil);
      expect(out).toEqual(lib);
      const id = [1, 2, 3, 4, 1000 + Math.floor(rand() * 9)][Math.floor(rand() * 5)]!;
      const out2 = upsertCustomPreset(lib, { ...evil, id });
      for (const b of builtinPresets()) expect(out2).toContainEqual(b);
    }
  });

  it('Lean 定理14: upsert は ID 一意性を保存する。追加・置換は常に isBuiltin=false', () => {
    const rand = rng(34);
    for (let i = 0; i < 100; i++) {
      const lib = randomLibrary(rand);
      const p: PenPreset = { ...builtinPresets()[2]!, id: FIRST_CUSTOM_ID + Math.floor(rand() * 9), isBuiltin: true, name: 'X' };
      const out = upsertCustomPreset(lib, p);
      expect(presetUniqueIds(out)).toBe(true);
      const hit = out.find((q) => q.id === p.id)!;
      expect(hit.isBuiltin).toBe(false);
    }
  });
});

describe('presets: 名前を付けて保存・上書き・削除', () => {
  it('保存 → ID は 1000 以上、標準の後ろに追加され、削除できる', () => {
    const r = savePresetAs(builtinPresets(), draft('  My Pen  '));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.preset).toMatchObject({ name: 'My Pen', isBuiltin: false, model: 'Meteor' });
    expect(r.preset.id).toBeGreaterThanOrEqual(FIRST_CUSTOM_ID);
    expect(r.library).toHaveLength(5);
    expect(deletePresetById(r.library, r.preset.id)).toHaveLength(4);
  });

  it('名前の検証: 空・長すぎ・標準名 (大文字小文字無視)・既存カスタム名', () => {
    const lib = builtinPresets();
    expect(savePresetAs(lib, draft('   '))).toEqual({ ok: false, reason: 'empty-name' });
    expect(savePresetAs(lib, draft('あ'.repeat(MAX_PRESET_NAME_LENGTH + 1)))).toEqual({ ok: false, reason: 'name-too-long' });
    expect(savePresetAs(lib, draft('あ'.repeat(MAX_PRESET_NAME_LENGTH))).ok).toBe(true);
    expect(savePresetAs(lib, draft('velvet'))).toEqual({ ok: false, reason: 'name-taken-builtin' });
    const first = savePresetAs(lib, draft('Mine'));
    if (!first.ok) throw new Error('unreachable');
    expect(savePresetAs(first.library, draft('mine'))).toEqual({ ok: false, reason: 'name-taken' });
    expect(validatePresetName('Mine', first.library, first.preset.id).ok).toBe(true);
  });

  it('上書き: 同じ ID・同じ位置で置換。自分の名前のままは OK、他人の名前は不可', () => {
    let lib = builtinPresets();
    for (const n of ['A', 'B', 'C']) {
      const r = savePresetAs(lib, draft(n));
      if (r.ok) lib = r.library;
    }
    const b = findPresetByName(lib, 'B')!;
    const ok = overwritePreset(lib, b.id, draft('B', { baseWidth: 20 }));
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.library.map((p) => p.name)).toEqual(['Velvet', 'Rococo', 'Meteor', 'Cobalt', 'A', 'B', 'C']);
      expect(findPresetByName(ok.library, 'B')!.baseWidth).toBe(20);
    }
    expect(overwritePreset(lib, b.id, draft('A'))).toEqual({ ok: false, reason: 'name-taken' });
    const renamed = overwritePreset(lib, b.id, draft('Bee'));
    expect(renamed.ok && findPresetByName(renamed.library, 'Bee')?.id === b.id).toBe(true);
  });

  it('標準プリセットは上書き不可、存在しない ID は not-found', () => {
    const lib = builtinPresets();
    expect(overwritePreset(lib, 1, draft('Velvet2'))).toEqual({ ok: false, reason: 'builtin-protected' });
    expect(overwritePreset(lib, 4242, draft('Nope'))).toEqual({ ok: false, reason: 'not-found' });
  });

  it('下書きは範囲内に丸められ、不正なモデル・非オブジェクトは null', () => {
    const d = sanitizeDraft({ name: 'x', model: 'Rococo', baseWidth: 9999, smoothing: 77, dynamics: { taperRatio: 5, speedRef: NaN } })!;
    expect(d.baseWidth).toBe(50);
    expect(d.smoothing).toBe(20);
    expect(d.dynamics.taperRatio).toBe(1);
    expect(d.dynamics.speedRef).toBe(3000);
    expect(sanitizeDraft({ name: 'x', model: 'Nope' })).toBeNull();
    expect(sanitizeDraft(null)).toBeNull();
    expect(sanitizeDraft({ name: '  ', model: 'Velvet' })).toBeNull();
  });

  it('presetToStrokeOptions: 太さ・手ブレ補正を上書きでき、結果は自己完結 (後からプリセットを変えても不変)', () => {
    const r = savePresetAs(builtinPresets(), draft('P', { model: 'Rococo', dynamics: { taperMaxPx: 20 } }));
    if (!r.ok) throw new Error('unreachable');
    const o = presetToStrokeOptions(r.preset, { canvasPx: 360 }, { baseWidth: 15, smoothing: 6 });
    expect(o).toMatchObject({ model: 'Rococo', mode: 'brush', baseWidth: 15, smoothing: 6, canvasPx: 360, minDist: 1 });
    expect(o.dynamics.taperMaxPx).toBe(20);
    const snapshot = JSON.stringify(o);
    r.preset.dynamics.taperMaxPx = 99;
    expect(JSON.stringify(o)).toBe(snapshot);
  });
});

describe('presets: 正規化・取り込み', () => {
  it('壊れた入力でも標準 4 種は必ず残る', () => {
    for (const bad of [undefined, null, 5, 'x', {}, [null, 1, 'a', {}]]) {
      expect(normalizeLibrary(bad)).toEqual(builtinPresets());
    }
  });

  it('保存データ側の標準と同じ ID・名前は無視/改名し、ID 衝突は振り直す', () => {
    const lib = normalizeLibrary([
      { id: 1, name: 'Velvet', model: 'Velvet', baseWidth: 5, smoothing: 2 },
      { id: 1000, name: 'A', model: 'Meteor', baseWidth: 5, smoothing: 2 },
      { id: 1000, name: 'A', model: 'Cobalt', baseWidth: 5, smoothing: 2 },
      { id: 1001, name: 'Bad', model: 'Nope' },
    ]);
    expect(presetUniqueIds(lib)).toBe(true);
    expect(lib.filter((p) => p.isBuiltin)).toEqual(builtinPresets());
    expect(customPresets(lib).map((p) => p.name)).toEqual(['Velvet (2)', 'A', 'A (2)']);
    expect(customPresets(lib).every((p) => p.id >= FIRST_CUSTOM_ID)).toBe(true);
  });

  it('取り込み: 同じ内容は追加せず、ID/名前の衝突は回避し、標準には触れない', () => {
    const base = savePresetAs(builtinPresets(), draft('Mine', { baseWidth: 7 }));
    if (!base.ok) throw new Error('unreachable');
    const incoming = [
      { id: base.preset.id, name: 'Mine', model: 'Meteor', baseWidth: 7, smoothing: 4 }, // 同内容 → skip
      { id: base.preset.id, name: 'Other', model: 'Cobalt', baseWidth: 3, smoothing: 1 }, // ID 衝突 → 振り直し
      { id: 5000, name: 'Mine', model: 'Velvet', baseWidth: 9, smoothing: 2 }, // 名前衝突 → (2)
      { id: 2, name: 'Rococo', model: 'Rococo', baseWidth: 1, smoothing: 1 }, // 標準 ID → 振り直し + 改名
    ];
    const { library, added } = mergeImportedPresets(base.library, incoming);
    expect(added.map((p) => p.name)).toEqual(['Other', 'Mine (2)', 'Rococo (2)']);
    expect(presetUniqueIds(library)).toBe(true);
    expect(library.filter((p) => p.isBuiltin)).toEqual(builtinPresets());
    expect(mergeImportedPresets(library, incoming).added).toEqual([]); // 冪等
  });
});
