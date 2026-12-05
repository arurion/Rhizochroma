import { describe, expect, it } from 'vitest';
import { MemoryStorage, PRESET_STORAGE_KEY, loadPresetLibrary, savePresetLibrary, serializeCustomPresets, type KeyValueStorage } from './presetStorage';
import { builtinPresets, customPresets, savePresetAs, type PenPreset } from './presets';

function withCustoms(): PenPreset[] {
  let lib = builtinPresets();
  for (const [name, model] of [['Soft', 'Velvet'], ['Hard', 'Meteor']] as const) {
    const r = savePresetAs(lib, { name, model, baseWidth: 9, smoothing: 5, dynamics: { speedRef: 4000 } });
    if (r.ok) lib = r.library;
  }
  return lib;
}

describe('presetStorage', () => {
  it('保存 → 読み込みで、カスタムプリセットが完全に復元される', () => {
    const s = new MemoryStorage();
    const lib = withCustoms();
    expect(savePresetLibrary(s, lib)).toBe(true);
    expect(loadPresetLibrary(s)).toEqual(lib);
  });

  it('標準プリセットは保存データに含めない (カスタムのみ)', () => {
    const parsed = JSON.parse(serializeCustomPresets(withCustoms())) as { version: number; presets: { name: string }[] };
    expect(parsed.version).toBe(1);
    expect(parsed.presets.map((p) => p.name)).toEqual(['Soft', 'Hard']);
  });

  it('保存データが無い / 壊れている / 版が違う / 読み出しが例外でも、標準 4 種を返す', () => {
    expect(loadPresetLibrary(new MemoryStorage())).toEqual(builtinPresets());
    const s = new MemoryStorage();
    s.setItem(PRESET_STORAGE_KEY, '{not json');
    expect(loadPresetLibrary(s)).toEqual(builtinPresets());
    s.setItem(PRESET_STORAGE_KEY, JSON.stringify({ version: 99, presets: [] }));
    expect(loadPresetLibrary(s)).toEqual(builtinPresets());
    s.setItem(PRESET_STORAGE_KEY, '42');
    expect(loadPresetLibrary(s)).toEqual(builtinPresets());
    const throwing: KeyValueStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => undefined,
    };
    expect(loadPresetLibrary(throwing)).toEqual(builtinPresets());
  });

  it('保存の失敗 (容量超過・プライベートモード) は false を返し、例外にしない', () => {
    const full: KeyValueStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(savePresetLibrary(full, withCustoms())).toBe(false);
  });

  it('保存データ中の壊れた項目は捨てられ、有効な項目だけ残る', () => {
    const s = new MemoryStorage();
    s.setItem(
      PRESET_STORAGE_KEY,
      JSON.stringify({ version: 1, presets: [{ id: 1000, name: 'Ok', model: 'Cobalt', baseWidth: 4, smoothing: 2 }, { id: 'x' }, 7] }),
    );
    expect(customPresets(loadPresetLibrary(s)).map((p) => p.name)).toEqual(['Ok']);
  });
});
