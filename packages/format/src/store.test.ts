import { makeStrokeOptions } from '@rhizochroma/core';
import { describe, expect, it } from 'vitest';
import { createProject, type Project, activeStrokes } from './schema';
import { ProjectStore } from './store';
import { optionsFor, rng, strokeInput, walk } from './testUtil';

function newStore(maxHistory?: number) {
  let t = 1_700_000_000_000;
  const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), {
    now: () => (t += 1000),
    ...(maxHistory === undefined ? {} : { maxHistory }),
  });
  return { store, key: store.ensureGlyph(0x3042) };
}
const ids = (s: ProjectStore, key: string) => activeStrokes(s.getCanvas(key)!).map((x) => x.id);
const canvasesOf = (p: Project) => JSON.parse(JSON.stringify(p.canvases)) as unknown;

describe('ProjectStore', () => {
  it('addStroke: ID は単調増加、cachedOutline は閉パス、入力配列とは別物として保持', () => {
    const { store, key } = newStore();
    const rand = rng(51);
    const input = strokeInput(rand);
    const a = store.addStroke(key, input);
    const b = store.addStroke(key, strokeInput(rand));
    expect([a.id, b.id]).toEqual([1, 2]);
    expect(a.cachedOutline![0]!.type).toBe('M');
    expect(a.cachedOutline![a.cachedOutline!.length - 1]!.type).toBe('Z');
    const before = JSON.stringify(activeStrokes(store.getCanvas(key)!)[0]!.rawPoints);
    (input.rawPoints as unknown as { x: number }[])[0]!.x = -9999;
    expect(JSON.stringify(activeStrokes(store.getCanvas(key)!)[0]!.rawPoints)).toBe(before);
    expect(store.project.nextStrokeId).toBe(3);
  });

  it('Lean 定理5/8: 途中の 1 画だけ削除でき、Undo は元の書き順位置へ完全復元する', () => {
    const { store, key } = newStore();
    const rand = rng(52);
    for (let i = 0; i < 5; i++) store.addStroke(key, strokeInput(rand));
    const original = canvasesOf(store.project);
    const victim = ids(store, key)[2]!;
    expect(store.deleteStroke(key, victim)?.id).toBe(victim);
    expect(ids(store, key)).toEqual([1, 2, 4, 5]);
    expect(store.undo(key)).toBe(true);
    expect(ids(store, key)).toEqual([1, 2, 3, 4, 5]);
    expect(canvasesOf(store.project)).toEqual(original);
    expect(store.redo(key)).toBe(true);
    expect(ids(store, key)).toEqual([1, 2, 4, 5]);
  });

  it('存在しない ID の削除・更新・移動は何もしない (false / null)', () => {
    const { store, key } = newStore();
    store.addStroke(key, strokeInput(rng(53)));
    expect(store.deleteStroke(key, 999)).toBeNull();
    expect(store.updateStroke(key, 999, {})).toBe(false);
    expect(store.moveStroke(key, 999, 0)).toBe(false);
    expect(store.setStrokeVisible(key, 999, false)).toBe(false);
    expect(store.canUndo(key)).toBe(true); // add だけ
    store.undo(key);
    expect(store.canUndo(key)).toBe(false);
  });

  it('Undo しても ID は再利用されない (add → undo → add で ID が進む)', () => {
    const { store, key } = newStore();
    const rand = rng(54);
    store.addStroke(key, strokeInput(rand));
    store.undo(key);
    expect(store.addStroke(key, strokeInput(rand)).id).toBe(2);
  });

  it('Lean 定理7: 設定の後付け変更で書き順・ID・rawPoints は不変、輪郭は再構築され、Undo で完全復元', () => {
    const { store, key } = newStore();
    const rand = rng(55);
    for (let i = 0; i < 3; i++) store.addStroke(key, strokeInput(rand, 'Cobalt'));
    const original = canvasesOf(store.project);
    const target = activeStrokes(store.getCanvas(key)!)[1]!;
    const rawBefore = JSON.stringify(target.rawPoints);
    expect(store.updateStroke(key, target.id, { preset: 'Thick', options: optionsFor('Cobalt', 30) })).toBe(true);
    const after = activeStrokes(store.getCanvas(key)!)[1]!;
    expect(ids(store, key)).toEqual([1, 2, 3]);
    expect(JSON.stringify(after.rawPoints)).toBe(rawBefore);
    expect(after.options.baseWidth).toBe(30);
    expect(after.preset).toBe('Thick');
    expect(after.cachedOutline).not.toEqual(target.cachedOutline);
    expect(store.undo(key)).toBe(true);
    expect(canvasesOf(store.project)).toEqual(original);
  });

  it('保存済みストロークはプリセット変更の影響を受けない (options は自己完結)', () => {
    const { store, key } = newStore();
    const s = store.addStroke(key, { ...strokeInput(rng(56)), options: makeStrokeOptions('Rococo', { dynamics: { taperMaxPx: 33 } }) });
    expect(s.options.dynamics.taperMaxPx).toBe(33);
  });

  it('moveStroke: 書き順を並べ替え、Undo/Redo で往復できる', () => {
    const { store, key } = newStore();
    const rand = rng(57);
    for (let i = 0; i < 4; i++) store.addStroke(key, strokeInput(rand));
    expect(store.moveStroke(key, 1, 3)).toBe(true);
    expect(ids(store, key)).toEqual([2, 3, 4, 1]);
    expect(store.moveStroke(key, 4, 0)).toBe(true);
    expect(ids(store, key)).toEqual([4, 2, 3, 1]);
    store.undo(key);
    expect(ids(store, key)).toEqual([2, 3, 4, 1]);
    store.undo(key);
    expect(ids(store, key)).toEqual([1, 2, 3, 4]);
    store.redo(key);
    expect(ids(store, key)).toEqual([2, 3, 4, 1]);
    expect(store.moveStroke(key, 2, 0)).toBe(false); // すでにその位置
    expect(store.moveStroke(key, 2, 99)).toBe(true); // 範囲外は末尾に丸める
    expect(ids(store, key)).toEqual([3, 4, 1, 2]);
  });

  it('表示/非表示の切替も Undo できる', () => {
    const { store, key } = newStore();
    const s = store.addStroke(key, strokeInput(rng(58)));
    expect(store.setStrokeVisible(key, s.id, false)).toBe(true);
    expect(activeStrokes(store.getCanvas(key)!)[0]!.visible).toBe(false);
    expect(store.setStrokeVisible(key, s.id, false)).toBe(false);
    store.undo(key);
    expect(activeStrokes(store.getCanvas(key)!)[0]!.visible).toBe(true);
  });

  it('新しい操作をすると Redo は破棄される。履歴は maxHistory で古い方から捨て、残りはフォールバック Undo で取り消せる', () => {
    const { store, key } = newStore(3);
    const rand = rng(59);
    for (let i = 0; i < 5; i++) store.addStroke(key, strokeInput(rand));
    store.undo(key);
    expect(store.canRedo(key)).toBe(true);
    store.addStroke(key, strokeInput(rand));
    expect(store.canRedo(key)).toBe(false);
    let undone = 0;
    while (store.undo(key)) undone++;
    expect(undone).toBe(5); // 履歴 3 件 + 履歴から落ちた古い 2 画はフォールバック Undo
    expect(ids(store, key)).toEqual([]);
  });

  it('ensureGlyph: 非 BMP のキャンバスを作れ、サロゲート・範囲外は拒否', () => {
    const { store } = newStore();
    expect(store.ensureGlyph(0x20bb7)).toBe('U+20BB7');
    expect(store.getCanvas('U+20BB7')).toMatchObject({ unicode: 0x20bb7, glyphName: 'u20BB7', label: '𠮷' });
    expect(store.ensureGlyph(0x20bb7)).toBe('U+20BB7'); // 冪等
    expect(() => store.ensureGlyph(0xd800)).toThrow(RangeError);
    expect(() => store.ensureGlyph(0x110000)).toThrow(RangeError);
  });

  it('誤用は例外: 未知のキャンバス・空の rawPoints', () => {
    const { store, key } = newStore();
    expect(() => store.addStroke('U+9999', strokeInput(rng(60)))).toThrow(/Unknown canvas/);
    expect(() => store.addStroke(key, { ...strokeInput(rng(60)), rawPoints: [] })).toThrow(/rawPoints/);
  });

  it('subscribe: 変更ごとに通知され、解除できる。Project は変更のたびに新しい参照になる', () => {
    const { store, key } = newStore();
    const seen: string[] = [];
    const off = store.subscribe((_, reason) => seen.push(reason));
    const p0 = store.project;
    store.addStroke(key, strokeInput(rng(61)));
    expect(store.project).not.toBe(p0);
    store.undo(key);
    off();
    store.redo(key);
    expect(seen).toEqual(['addStroke', 'undo']);
  });

  it('rebuildAllOutlines: cachedOutline を rawPoints + options から再構築する', () => {
    const { store, key } = newStore();
    store.addStroke(key, strokeInput(rng(62), 'Rococo'));
    const expected = activeStrokes(store.getCanvas(key)!)[0]!.cachedOutline;
    const p = JSON.parse(JSON.stringify(store.project)) as Project;
    delete activeStrokes(p.canvases[key]!)[0]!.cachedOutline;
    const store2 = new ProjectStore(p);
    expect(store2.rebuildAllOutlines()).toBe(1);
    expect(activeStrokes(store2.getCanvas(key)!)[0]!.cachedOutline).toEqual(expected);
  });

  it('プロパティ: ランダムな操作列を全 Undo すると初期状態、全 Redo すると最終状態に一致する', () => {
    for (const seed of [71, 72, 73, 74, 75]) {
      const { store, key } = newStore(10_000);
      const rand = rng(seed);
      const initial = canvasesOf(store.project);
      for (let step = 0; step < 80; step++) {
        const list = activeStrokes(store.getCanvas(key)!);
        const pick = list.length > 0 ? list[Math.floor(rand() * list.length)]! : undefined;
        const r = rand();
        if (r < 0.35 || !pick) store.addStroke(key, { preset: 'p', options: optionsFor('Velvet', 4 + rand() * 20), rawPoints: walk(rand, 3 + Math.floor(rand() * 8)) }, Math.floor(rand() * (list.length + 1)));
        else if (r < 0.55) store.deleteStroke(key, pick.id);
        else if (r < 0.7) store.updateStroke(key, pick.id, { options: optionsFor('Meteor', 3 + rand() * 30) });
        else if (r < 0.85) store.moveStroke(key, pick.id, Math.floor(rand() * list.length));
        else store.setStrokeVisible(key, pick.id, rand() < 0.5);
        const strokeIds = ids(store, key);
        expect(new Set(strokeIds).size).toBe(strokeIds.length); // ID 一意 (定理6)
      }
      const final = canvasesOf(store.project);
      while (store.undo(key));
      expect(canvasesOf(store.project)).toEqual(initial);
      while (store.redo(key));
      expect(canvasesOf(store.project)).toEqual(final);
    }
  });
});
