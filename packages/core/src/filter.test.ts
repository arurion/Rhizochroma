import { describe, expect, it } from 'vitest';
import { dropInvalidAndDuplicates, dropShortSteps, filterPoints, movingAverage, sanitizeSmoothing } from './filter';
import type { RawPoint } from './types';

const P = (x: number, y: number, t: number): RawPoint => ({ x, y, t });

describe('filter', () => {
  it('(x, y, t) が完全一致する連続点を除外し、非有限値も捨てる', () => {
    const out = dropInvalidAndDuplicates([P(0, 0, 0), P(0, 0, 0), P(0, 0, 1), P(NaN, 1, 2), P(5, Infinity, 3)]);
    expect(out.map((p) => p.t)).toEqual([0, 1]);
  });

  it('minDist 未満の点を間引く (始点は常に採用)', () => {
    const out = dropShortSteps([P(0, 0, 0), P(0.5, 0, 1), P(1.2, 0, 2), P(1.5, 0, 3), P(3, 0, 4)], 1.0);
    expect(out.map((p) => p.x)).toEqual([0, 1.2, 3]);
  });

  it('smoothing は 1..20 の整数に丸める', () => {
    expect(sanitizeSmoothing(0)).toBe(1);
    expect(sanitizeSmoothing(99)).toBe(20);
    expect(sanitizeSmoothing(4.4)).toBe(4);
    expect(sanitizeSmoothing(NaN)).toBe(1);
  });

  it('可変ウィンドウ移動平均: 先頭は窓 1 点、以降は直近最大 N 点の平均', () => {
    const out = movingAverage([P(0, 0, 0), P(10, 0, 1), P(20, 0, 2), P(30, 0, 3)], 3);
    expect(out.map((p) => p.x)).toEqual([0, 5, 10, 20]);
    expect(out.map((p) => p.t)).toEqual([0, 1, 2, 3]);
  });

  it('終点は最後の生入力点へスナップする', () => {
    const raw = [P(0, 0, 0), P(10, 0, 1), P(20, 0, 2), P(30, 0, 3)];
    const out = filterPoints(raw, { minDist: 1, smoothing: 4 });
    expect(out[out.length - 1]).toMatchObject({ x: 30, y: 0, t: 3 });
    expect(out[0]).toMatchObject({ x: 0, y: 0 });
  });

  it('入力配列を変更しない (非破壊)', () => {
    const raw = Object.freeze([P(0, 0, 0), P(10, 0, 1), P(20, 5, 2)].map((p) => Object.freeze(p)));
    expect(() => filterPoints(raw, { minDist: 1, smoothing: 5 })).not.toThrow();
  });

  it('1 点・空入力でも壊れない', () => {
    expect(filterPoints([], { minDist: 1, smoothing: 4 })).toEqual([]);
    expect(filterPoints([P(1, 2, 3)], { minDist: 1, smoothing: 4 })).toHaveLength(1);
  });
});
