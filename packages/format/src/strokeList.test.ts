import { describe, expect, it } from 'vitest';
import { deleteStrokeById, insertAt, removeAt, uniqueIds, updateOptionsById } from './strokeList';
import { rng } from './testUtil';

interface S {
  id: number;
  options: { w: number };
  raw: number[];
}
const mk = (rand: () => number, n: number): S[] =>
  Array.from({ length: n }, (_, i) => ({ id: i + 1, options: { w: Math.floor(rand() * 100) }, raw: [rand(), rand()] }));

describe('strokeList (Lean 定理5〜8)', () => {
  it('定理5: 削除は tid だけを除き、他は一切変更しない (mem ↔ mem ∧ id ≠ tid)', () => {
    const rand = rng(21);
    for (let n = 0; n < 12; n++) {
      const xs = mk(rand, n);
      const tid = Math.floor(rand() * (n + 2));
      const out = deleteStrokeById(xs, tid);
      for (const s of xs) expect(out.includes(s)).toBe(s.id !== tid);
      for (const s of out) expect(xs.includes(s)).toBe(true);
    }
  });

  it('定理6: 削除は ID 一意性を保存する', () => {
    const rand = rng(22);
    for (let n = 0; n < 12; n++) {
      const xs = mk(rand, n);
      expect(uniqueIds(xs)).toBe(true);
      expect(uniqueIds(deleteStrokeById(xs, Math.floor(rand() * 14)))).toBe(true);
    }
    expect(uniqueIds([{ id: 1 }, { id: 2 }, { id: 1 }])).toBe(false);
  });

  it('定理7: 設定変更で ID 列・順序・rawPoints は不変', () => {
    const rand = rng(23);
    for (let n = 1; n < 12; n++) {
      const xs = mk(rand, n);
      const tid = 1 + Math.floor(rand() * n);
      const out = updateOptionsById(xs, tid, { w: 999 });
      expect(out.map((s) => s.id)).toEqual(xs.map((s) => s.id));
      out.forEach((s, i) => {
        expect(s.raw).toBe(xs[i]!.raw);
        expect(s.options.w).toBe(s.id === tid ? 999 : xs[i]!.options.w);
      });
    }
  });

  it('定理8: removeAt → insertAt は元の配列を完全復元する (全 index)', () => {
    const rand = rng(24);
    for (let n = 1; n < 12; n++) {
      const xs = mk(rand, n);
      for (let idx = 0; idx < n; idx++) {
        const r = removeAt(idx, xs)!;
        expect(r[1]).toHaveLength(n - 1);
        expect(insertAt(idx, r[0], r[1])).toEqual(xs);
      }
    }
  });

  it('removeAt は範囲外で null、insertAt は範囲外で末尾に追加', () => {
    expect(removeAt(0, [])).toBeNull();
    expect(removeAt(3, [1, 2, 3])).toBeNull();
    expect(removeAt(-1, [1, 2, 3])).toBeNull();
    expect(insertAt(99, 9, [1, 2])).toEqual([1, 2, 9]);
    expect(insertAt(-5, 9, [1, 2])).toEqual([9, 1, 2]);
    expect(insertAt(0, 9, [])).toEqual([9]);
  });
});
