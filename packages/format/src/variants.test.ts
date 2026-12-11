import { makeStrokeOptions } from '@rhizochroma/core';
import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, activeStrokes, activeVariant, createProject, liveVariants, trashedVariants, validateProject, type Project } from './schema';
import { parseProject, serializeProject } from './serializer';
import { ProjectStore } from './store';
import { rng, strokeInput } from './testUtil';
import {
  exportableGlyphs,
  firstActiveVariant,
  popLast,
  purgeGlyph,
  restoreOne,
  restoreVariant,
  softDeleteList,
  softDeleteOne,
  softDeleteVariantSafe,
  validActiveVariant,
  type GlyphLike,
  type VariantLike,
} from './trash';

function make() {
  let t = 1_700_000_000_000;
  const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => (t += 1000) });
  return { store, a: store.ensureGlyph(0x3042), b: store.ensureGlyph(0x20bb7) };
}
const ids = (store: ProjectStore, key: string) => activeStrokes(store.getCanvas(key)!).map((s) => s.id);
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('trash.ts: Lean 4 状態遷移モデルの写し (定理17〜26)', () => {
  const glyphs = (rand: () => number): GlyphLike[] =>
    Array.from({ length: 1 + Math.floor(rand() * 6) }, (_, i) => ({ key: i === 0 ? '.notdef' : `U+${i}`, isNotdef: i === 0, deleted: rand() < 0.4 }));

  it('定理17/18: ゴミ箱へ移してもストロークは変わらず、復元すると元に戻る', () => {
    const g = { key: 'U+1', isNotdef: false, deleted: false, strokeCount: 7 };
    expect(softDeleteOne('U+1', g).strokeCount).toBe(7);
    expect(softDeleteOne('U+1', g).deleted).toBe(true);
    expect(restoreOne('U+1', softDeleteOne('U+1', g))).toEqual(g);
    expect(softDeleteOne('U+2', g)).toEqual(g); // 別の文字には効かない
  });

  it('定理19/20: .notdef はゴミ箱にも完全削除にも入らない (任意の対象キーで)', () => {
    const rand = rng(1);
    for (let i = 0; i < 100; i++) {
      const xs = glyphs(rand);
      const tid = rand() < 0.5 ? '.notdef' : `U+${Math.floor(rand() * 7)}`;
      const nd = xs.find((g) => g.isNotdef)!;
      expect(softDeleteList(tid, xs)).toContainEqual(nd);
      expect(purgeGlyph(tid, xs)).toContainEqual(nd);
    }
  });

  it('定理21: 書き出し対象にゴミ箱の文字は含まれない', () => {
    const rand = rng(2);
    for (let i = 0; i < 100; i++) for (const g of exportableGlyphs(glyphs(rand))) expect(g.deleted).toBe(false);
  });

  it('定理22: popLast は init ++ [last] = 元の配列 (フォールバック Undo が最後の 1 画を取る)', () => {
    expect(popLast([])).toBeNull();
    for (const xs of [[1], [1, 2], [1, 2, 3, 4]]) {
      const [init, last] = popLast(xs)!;
      expect([...init, last]).toEqual(xs);
    }
  });

  const v = (id: number, del = false): VariantLike & { name: string } => ({ id, deletedAt: del ? 1 : null, name: `v${id}` });

  it('定理25: 候補を消しても、常に有効な採用候補が 1 つ以上ある (最後の 1 つなら空の候補を補充)', () => {
    const rand = rng(3);
    for (let i = 0; i < 300; i++) {
      const n = 1 + Math.floor(rand() * 5);
      const variants = Array.from({ length: n }, (_, k) => v(k + 1, k > 0 && rand() < 0.3));
      const live = variants.filter((x) => x.deletedAt === null);
      const gb = { activeVariantId: live[Math.floor(rand() * live.length)]!.id, variants };
      expect(validActiveVariant(gb)).toBe(true);
      const vid = Math.floor(rand() * (n + 2));
      expect(validActiveVariant(softDeleteVariantSafe(vid, v(99), gb, 5))).toBe(true);
    }
    const only = { activeVariantId: 1, variants: [v(1)] };
    const out = softDeleteVariantSafe(1, v(2), only, 9);
    expect(out.activeVariantId).toBe(2);
    expect(out.variants.map((x) => [x.id, x.deletedAt])).toEqual([[2, null], [1, 9]]);
    expect(firstActiveVariant([v(1, true), v(2)])?.id).toBe(2);
  });

  it('定理26: 復元しても他の候補は消えず、採用中の候補は変わらない (共存)', () => {
    const gb = { activeVariantId: 1, variants: [v(1), v(2, true), v(3, true)] };
    const r = restoreVariant(2, gb);
    expect(r.activeVariantId).toBe(1);
    expect(r.variants.map((x) => x.deletedAt)).toEqual([null, null, 1]);
    expect(validActiveVariant(r)).toBe(true);
  });
});

describe('ProjectStore: 採用候補 (Variants)', () => {
  it('新規作成は採用され、複製はストロークを新しい ID でコピーする (元は不変)', () => {
    const { store, a } = make();
    const rand = rng(5);
    const s1 = store.addStroke(a, strokeInput(rand));
    store.addStroke(a, strokeInput(rand));
    const first = activeVariant(store.getCanvas(a)!);
    const dup = store.createVariant(a, { duplicateFrom: first.id, name: '  別案  ' });
    expect(dup.name).toBe('別案');
    expect(activeVariant(store.getCanvas(a)!).id).toBe(dup.id);
    expect(dup.strokes.map((s) => s.id)).toEqual([3, 4]);
    expect(dup.strokes[0]!.rawPoints).toEqual(s1.rawPoints);
    expect(dup.strokes[0]!.rawPoints).not.toBe(s1.rawPoints);
    expect(store.getCanvas(a)!.variants.find((x) => x.id === first.id)!.strokes.map((s) => s.id)).toEqual([1, 2]);
    expect(store.createVariant(a).strokes).toEqual([]);
    expect(store.project.nextStrokeId).toBe(5);
  });

  it('採用の切替: ゴミ箱の案・存在しない案は不可。切り替えると描く先 (採用中) が変わる', () => {
    const { store, a } = make();
    const v1 = activeVariant(store.getCanvas(a)!).id;
    const v2 = store.createVariant(a).id;
    store.addStroke(a, strokeInput(rng(6))); // v2 に描く
    expect(store.setActiveVariant(a, v1)).toBe(true);
    expect(ids(store, a)).toEqual([]);
    expect(store.setActiveVariant(a, v1)).toBe(false); // すでに採用中
    expect(store.setActiveVariant(a, 9999)).toBe(false);
    store.softDeleteVariant(a, v2);
    expect(store.setActiveVariant(a, v2)).toBe(false);
  });

  it('定理25: 採用中の案をゴミ箱へ移すと、残った有効な案に切り替わる。最後の 1 つなら空の案を補充する', () => {
    const { store, a } = make();
    const v1 = activeVariant(store.getCanvas(a)!).id;
    const v2 = store.createVariant(a).id;
    expect(store.softDeleteVariant(a, v2)).toBe(true);
    expect(activeVariant(store.getCanvas(a)!).id).toBe(v1);
    expect(trashedVariants(store.getCanvas(a)!).map((v) => v.id)).toEqual([v2]);
    store.softDeleteVariant(a, v1); // 最後の有効な案
    const c = store.getCanvas(a)!;
    expect(liveVariants(c)).toHaveLength(1);
    expect(liveVariants(c)[0]!.strokes).toEqual([]);
    expect(c.activeVariantId).toBe(liveVariants(c)[0]!.id);
    expect(store.softDeleteVariant(a, 9999)).toBe(false);
  });

  it('ゴミ箱の案はストロークを保ち、復元しても採用中の案を上書きせず共存する (定理26)', () => {
    const { store, a } = make();
    const v1 = activeVariant(store.getCanvas(a)!).id;
    store.addStroke(a, strokeInput(rng(7)));
    store.softDeleteVariant(a, v1); // 補充された空の案が採用される
    const current = activeVariant(store.getCanvas(a)!).id;
    store.addStroke(a, strokeInput(rng(8))); // 今は別案を描いている
    expect(store.restoreVariant(a, v1)).toBe(true);
    expect(activeVariant(store.getCanvas(a)!).id).toBe(current); // 上書きしない
    expect(store.getCanvas(a)!.variants.find((v) => v.id === v1)!.strokes).toHaveLength(1); // 消えていない
    expect(liveVariants(store.getCanvas(a)!).map((v) => v.id).sort()).toEqual([v1, current].sort());
    expect(store.restoreVariant(a, v1)).toBe(false); // すでに有効
  });

  it('完全削除はゴミ箱の案だけ。有効な案は消せない', () => {
    const { store, a } = make();
    const v1 = activeVariant(store.getCanvas(a)!).id;
    const v2 = store.createVariant(a).id;
    expect(store.purgeVariant(a, v2)).toBe(false);
    store.softDeleteVariant(a, v2);
    expect(store.purgeVariant(a, v2)).toBe(true);
    expect(store.getCanvas(a)!.variants.map((v) => v.id)).toEqual([v1]);
  });

  it('名前の変更。空名は不可', () => {
    const { store, a } = make();
    const id = activeVariant(store.getCanvas(a)!).id;
    expect(store.renameVariant(a, id, '  清書  ')).toBe(true);
    expect(activeVariant(store.getCanvas(a)!).name).toBe('清書');
    expect(store.renameVariant(a, id, '   ')).toBe(false);
  });
});

describe('ProjectStore: 文字のゴミ箱 (2 段階削除)', () => {
  it('ゴミ箱へ移してもストロークは残り、復元で戻る。.notdef は不可 (定理17〜19)', () => {
    const { store, a } = make();
    store.addStroke(a, strokeInput(rng(9)));
    expect(store.softDeleteGlyph(a)).toBe(true);
    expect(store.getCanvas(a)!.deletedAt).not.toBeNull();
    expect(ids(store, a)).toEqual([1]);
    expect(store.softDeleteGlyph(a)).toBe(false);
    expect(store.restoreGlyph(a)).toBe(true);
    expect(store.getCanvas(a)!.deletedAt).toBeNull();
    expect(store.softDeleteGlyph('.notdef')).toBe(false);
    expect(store.purgeGlyph('.notdef')).toBe(false);
    expect(store.getCanvas('.notdef')!.deletedAt).toBeNull();
  });

  it('完全削除でキャンバスと履歴が消える。.notdef は残る (定理20)', () => {
    const { store, a, b } = make();
    store.addStroke(a, strokeInput(rng(10)));
    expect(store.purgeGlyph(a)).toBe(true);
    expect(store.getCanvas(a)).toBeUndefined();
    expect(store.canUndo(a)).toBe(false);
    expect(Object.keys(store.project.canvases)).toEqual(['.notdef', b]);
    expect(store.purgeGlyph('U+9999')).toBe(false);
  });

  it('ゴミ箱にある文字を追加し直すと、削除前の内容ごと復元される', () => {
    const { store, a } = make();
    store.addStroke(a, strokeInput(rng(11)));
    store.softDeleteGlyph(a);
    expect(store.ensureGlyph(0x3042)).toBe(a);
    expect(store.getCanvas(a)!.deletedAt).toBeNull();
    expect(ids(store, a)).toEqual([1]);
  });
});

describe('ProjectStore: 文字・候補ごとの独立 Undo/Redo', () => {
  it('定理23: ある文字で Undo しても、他の文字には影響しない', () => {
    const { store, a, b } = make();
    const rand = rng(12);
    store.addStroke(a, strokeInput(rand));
    store.addStroke(b, strokeInput(rand));
    store.addStroke(b, strokeInput(rand));
    store.undo(a);
    expect(ids(store, a)).toEqual([]);
    expect(ids(store, b)).toEqual([2, 3]);
    store.undo(b);
    expect(ids(store, b)).toEqual([2]);
    expect(store.canRedo(a)).toBe(true);
    expect(store.canRedo(b)).toBe(true);
    store.redo(a);
    expect(ids(store, a)).toEqual([1]);
    expect(ids(store, b)).toEqual([2]);
  });

  it('案ごとに履歴が独立し、切り替えると、その案の履歴で Undo される', () => {
    const { store, a } = make();
    const rand = rng(13);
    const v1 = activeVariant(store.getCanvas(a)!).id;
    store.addStroke(a, strokeInput(rand)); // v1: 1 画
    store.createVariant(a); // v2 (空) を採用
    store.addStroke(a, strokeInput(rand)); // v2: 1 画
    store.addStroke(a, strokeInput(rand)); // v2: 2 画
    store.undo(a);
    expect(ids(store, a)).toEqual([2]);
    store.setActiveVariant(a, v1);
    expect(ids(store, a)).toEqual([1]);
    expect(store.canRedo(a)).toBe(false); // v1 の redo は空 (v2 の redo は別)
    store.undo(a);
    expect(ids(store, a)).toEqual([]);
    expect(store.getCanvas(a)!.variants.find((v) => v.id !== v1)!.strokes.map((s) => s.id)).toEqual([2]); // v2 は無傷
  });

  it('フォールバック Undo: 履歴が空でも、保存済みの最後の 1 画を取り消し、Redo で戻せる', () => {
    const src = make();
    const rand = rng(14);
    for (let i = 0; i < 3; i++) src.store.addStroke(src.a, strokeInput(rand));
    // 履歴を持たない状態 (リロード後・過去データを開いた直後) を再現する
    const parsed = parseProject(serializeProject(src.store.project));
    if (!parsed.ok) throw new Error('unreachable');
    const reloaded = new ProjectStore(parsed.value);
    const key = src.a;
    expect(reloaded.canUndo(key)).toBe(true);
    expect(reloaded.canRedo(key)).toBe(false);
    expect(reloaded.undo(key)).toBe(true);
    expect(ids(reloaded, key)).toEqual([1, 2]);
    expect(reloaded.canRedo(key)).toBe(true);
    expect(reloaded.redo(key)).toBe(true);
    expect(ids(reloaded, key)).toEqual([1, 2, 3]);
    while (reloaded.undo(key));
    expect(ids(reloaded, key)).toEqual([]);
    expect(reloaded.canUndo(key)).toBe(false);
    expect(reloaded.undo(key)).toBe(false);
  });

  it('プロパティ: ランダムな操作列の後、各文字を独立に全 Undo/Redo して初期/最終状態に一致する', () => {
    for (const seed of [21, 22, 23]) {
      const { store, a, b } = make();
      const rand = rng(seed);
      const snapshot = () => JSON.stringify([a, b].map((k) => store.getCanvas(k)!.variants));
      for (let step = 0; step < 60; step++) {
        const key = rand() < 0.5 ? a : b;
        const list = activeStrokes(store.getCanvas(key)!);
        const pick = list.length ? list[Math.floor(rand() * list.length)]! : undefined;
        const r = rand();
        if (r < 0.45 || !pick) store.addStroke(key, { preset: 'p', options: makeStrokeOptions('Cobalt'), rawPoints: [{ x: 100 + step, y: 200, t: 0 }, { x: 300, y: 250, t: 20 }] });
        else if (r < 0.65) store.deleteStroke(key, pick.id);
        else if (r < 0.8) store.moveStroke(key, pick.id, Math.floor(rand() * list.length));
        else if (r < 0.9) store.undo(key);
        else store.redo(key);
      }
      // 最後に各文字へ 1 画足して Redo を空にしてから、独立に全 Undo → 全 Redo する
      for (const k of [a, b]) store.addStroke(k, { preset: 'p', options: makeStrokeOptions('Cobalt'), rawPoints: [{ x: 10, y: 10, t: 0 }] });
      const finalState = snapshot();
      for (const k of [a, b]) while (store.undo(k));
      for (const k of [a, b]) expect(activeStrokes(store.getCanvas(k)!)).toEqual([]);
      for (const k of [a, b]) while (store.redo(k));
      expect(snapshot()).toBe(finalState);
    }
  });
});

describe('スキーマ: 旧形式の自動移行と検証', () => {
  const legacyOf = (p: Project): unknown => {
    const o = clone(p) as unknown as { formatVersion: string; nextVariantId?: number; canvases: Record<string, Record<string, unknown>> };
    o.formatVersion = '1.0.0';
    delete o.nextVariantId;
    for (const c of Object.values(o.canvases)) {
      const variants = c.variants as { strokes: unknown }[];
      c.strokes = variants[0]!.strokes;
      delete c.variants;
      delete c.activeVariantId;
      delete c.deletedAt;
    }
    return o;
  };

  it('1.0.x の文字ごとの strokes を、単一の候補へ移行し、ID を割り当てる (ストロークは保たれる)', () => {
    const { store, a, b } = make();
    store.addStroke(a, strokeInput(rng(31)));
    store.addStroke(b, strokeInput(rng(32)));
    const r = validateProject(legacyOf(store.project));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.formatVersion).toBe(FORMAT_VERSION); // 旧い版 (1.0.0) は現在の版 (1.2.0) へ繰り上げる
    for (const k of ['.notdef', a, b]) {
      const c = r.value.canvases[k]!;
      expect(c.variants).toHaveLength(1);
      expect(c.activeVariantId).toBe(c.variants[0]!.id);
      expect(c.deletedAt).toBeNull();
    }
    expect(activeStrokes(r.value.canvases[a]!).map((s) => s.id)).toEqual([1]);
    expect(new Set(Object.values(r.value.canvases).map((c) => c.activeVariantId)).size).toBe(3); // ID は一意
    expect(r.value.nextVariantId).toBeGreaterThan(Math.max(...Object.values(r.value.canvases).map((c) => c.activeVariantId)));
    expect(r.warnings.join('\n')).toMatch(/migrated legacy strokes/);
  });

  it('不正な採用候補は直す: ゴミ箱の案を指す・存在しない ID → 最初の有効な案。有効な案が無ければ空の案を補充', () => {
    const { store, a } = make();
    const bad = clone(store.project) as Project;
    const c = bad.canvases[a]!;
    c.activeVariantId = 9999;
    const r1 = validateProject(bad);
    expect(r1.ok && r1.value.canvases[a]!.activeVariantId).toBe(c.variants[0]!.id);

    const none = clone(store.project) as Project;
    none.canvases[a]!.variants[0]!.deletedAt = 5;
    const r2 = validateProject(none);
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(liveVariants(r2.value.canvases[a]!)).toHaveLength(1);
      expect(r2.value.canvases[a]!.variants).toHaveLength(2);
      expect(r2.warnings.join('\n')).toMatch(/no live variant/);
    }
  });

  it('.notdef の deletedAt は常に null に直す。候補 ID の重複・不正は拒否する', () => {
    const { store } = make();
    const p = clone(store.project) as Project;
    p.canvases['.notdef']!.deletedAt = 123;
    const r = validateProject(p);
    expect(r.ok && r.value.canvases['.notdef']!.deletedAt).toBeNull();

    const dup = clone(store.project) as Project;
    dup.canvases['.notdef']!.variants.push({ id: dup.canvases['.notdef']!.variants[0]!.id, name: 'x', deletedAt: null, strokes: [] });
    expect(validateProject(dup).ok).toBe(false);
  });

  it('新しい版で保存し、ゴミ箱・採用中の案・nextVariantId を含めて往復できる', () => {
    const { store, a } = make();
    store.addStroke(a, strokeInput(rng(33)));
    store.createVariant(a, { duplicateFrom: activeVariant(store.getCanvas(a)!).id });
    store.softDeleteVariant(a, activeVariant(store.getCanvas(a)!).id);
    store.softDeleteGlyph(store.ensureGlyph(0x20bb7));
    const text = serializeProject(store.project);
    expect(JSON.parse(text).formatVersion).toBe(FORMAT_VERSION);
    const r = parseProject(text);
    expect(r.ok && r.value).toEqual(store.project);
  });
});
