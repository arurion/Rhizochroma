import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPresets, savePresetAs } from './presets';
import { createProject, activeStrokes } from './schema';
import { Autosaver, MemoryBackend, parseProject, serializeProject } from './serializer';
import { ProjectStore } from './store';
import { rng, strokeInput } from './testUtil';

function sampleStore() {
  const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => 1733300000000 });
  const rand = rng(81);
  store.addStroke(store.ensureGlyph(0x20bb7), strokeInput(rand, 'Rococo'));
  store.addStroke(store.ensureGlyph(0x3042), strokeInput(rand, 'Velvet'));
  return store;
}

describe('serializer', () => {
  it('serialize → parse で完全に往復する (非 BMP を含む)', () => {
    const p = sampleStore().project;
    const r = parseProject(serializeProject(p));
    expect(r.ok && r.value).toEqual(p);
    expect(serializeProject(p, { pretty: true })).toContain('\n  ');
  });

  it('cachedOutline を省いて保存しても、読み込み後に rawPoints から同じ輪郭を再構築できる', () => {
    const store = sampleStore();
    const expected = activeStrokes(store.getCanvas('U+20BB7')!)[0]!.cachedOutline;
    const text = serializeProject(store.project, { includeCachedOutline: false });
    expect(text).not.toContain('cachedOutline');
    expect(text.length).toBeLessThan(serializeProject(store.project).length);
    const r = parseProject(text);
    if (!r.ok) throw new Error('unreachable');
    const store2 = new ProjectStore(r.value);
    store2.rebuildAllOutlines();
    expect(activeStrokes(store2.getCanvas('U+20BB7')!)[0]!.cachedOutline).toEqual(expected);
  });

  it('presetLibrary を渡すとカスタムプリセットのみ同梱し、標準 4 種は含めない', () => {
    const lib = savePresetAs(builtinPresets(), { name: 'Mine', model: 'Meteor', baseWidth: 7, smoothing: 2 });
    if (!lib.ok) throw new Error('unreachable');
    const parsed = JSON.parse(serializeProject(sampleStore().project, { presetLibrary: lib.library })) as { penPresets: { name: string }[] };
    expect(parsed.penPresets.map((p) => p.name)).toEqual(['Mine']);
  });

  it('壊れた JSON は例外にせず errors で返す', () => {
    const r = parseProject('{oops');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/JSON parse error/);
    expect(parseProject('123').ok).toBe(false);
  });
});

describe('Autosaver', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('連続した変更は debounce され、静止後に 1 回だけ保存する', async () => {
    const backend = new MemoryBackend();
    let n = 0;
    const saver = new Autosaver(() => `v${++n}`, backend, { debounceMs: 1000 });
    saver.schedule();
    await vi.advanceTimersByTimeAsync(600);
    saver.schedule();
    await vi.advanceTimersByTimeAsync(600);
    expect(backend.saves).toBe(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(backend.saves).toBe(1);
    expect(await backend.load()).toBe('v1');
  });

  it('flush は即時保存し、待機中のタイマーを取り消す', async () => {
    const backend = new MemoryBackend();
    const saver = new Autosaver(() => 'now', backend, { debounceMs: 1000 });
    saver.schedule();
    await saver.flush();
    expect(backend.saves).toBe(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(backend.saves).toBe(1);
  });

  it('dispose 後は保存しない。保存失敗は onError に渡り、以降の保存を止めない', async () => {
    const b1 = new MemoryBackend();
    const s1 = new Autosaver(() => 'x', b1, { debounceMs: 100 });
    s1.schedule();
    s1.dispose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(b1.saves).toBe(0);

    const errors: unknown[] = [];
    let fail = true;
    const flaky = {
      load: () => Promise.resolve(null),
      save: () => (fail ? Promise.reject(new Error('disk full')) : Promise.resolve()),
    };
    const s2 = new Autosaver(() => 'y', flaky, { onError: (e) => errors.push(e) });
    await s2.flush();
    expect(errors).toHaveLength(1);
    fail = false;
    await s2.flush();
    expect(errors).toHaveLength(1);
  });
});
