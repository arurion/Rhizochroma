import { describe, expect, it } from 'vitest';
import { inputScale, screenWidthToEm, screenWidthToEmInt } from './scale';
import { rng } from './testUtil';

describe('scale', () => {
  it('inputScale = canvasPx / 1000、不正値は 1', () => {
    expect(inputScale(500)).toBe(0.5);
    expect(inputScale(2000)).toBe(2);
    expect(inputScale(0)).toBe(1);
    expect(inputScale(NaN)).toBe(1);
    expect(inputScale(-3)).toBe(1);
  });

  it('screenWidthToEm: 360px キャンバスの 12px は約 33.3 EM、canvasPx 0 は無変換', () => {
    expect(screenWidthToEm(12, 360)).toBeCloseTo(33.333, 3);
    expect(screenWidthToEm(12, 0)).toBe(12);
  });

  it('Lean 定理15: 1 ≤ w ならば整数 (切り上げ) 版の EM 幅も 1 以上', () => {
    const rand = rng(11);
    for (let i = 0; i < 3000; i++) {
      const w = 1 + Math.floor(rand() * 50);
      const canvasPx = Math.floor(rand() * 20000);
      expect(screenWidthToEmInt(w, canvasPx)).toBeGreaterThanOrEqual(1);
    }
    expect(screenWidthToEmInt(7, 0)).toBe(7);
    expect(screenWidthToEmInt(12, 360)).toBe(34);
  });

  it('正の幅は常に正の幅へ写る', () => {
    for (const c of [1, 100, 360, 1000, 9999]) expect(screenWidthToEm(0.5, c)).toBeGreaterThan(0);
  });
});
