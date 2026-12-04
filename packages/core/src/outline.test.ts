import { describe, expect, it } from 'vitest';
import { buildOutline, circleOutline } from './outline';
import { sampleCenterline } from './spline';
import { randomStroke, rng } from './testUtil';
import { isClosedOutline, type PathCommand } from './types';

function coords(cmds: readonly PathCommand[]): number[] {
  const out: number[] = [];
  for (const c of cmds) {
    if (c.type === 'M' || c.type === 'L') out.push(c.x, c.y);
    if (c.type === 'C') out.push(c.cp1x, c.cp1y, c.cp2x, c.cp2y, c.x, c.y);
  }
  return out;
}

describe('outline', () => {
  it('単一点: M C C C C Z の円 (SPEC §2.3)', () => {
    const cmds = buildOutline([{ x: 100, y: 100 }], [20]);
    expect(cmds.map((c) => c.type).join('')).toBe('MCCCCZ');
    expect(cmds).toEqual(circleOutline(100, 100, 10));
    expect(cmds[0]).toEqual({ type: 'M', x: 110, y: 100 });
  });

  it('空入力は []', () => {
    expect(buildOutline([], [])).toEqual([]);
  });

  it('Lean 定理1: 1 点以上なら必ず M で始まり Z で閉じ、M と Z は 1 回ずつ', () => {
    const rand = rng(3);
    for (let n = 1; n <= 60; n++) {
      const pts = randomStroke(rand, n);
      const { points, widths } = sampleCenterline(pts, pts.map(() => 5 + rand() * 60));
      const cmds = buildOutline(points, widths);
      expect(isClosedOutline(cmds)).toBe(true);
      expect(cmds.filter((c) => c.type === 'M')).toHaveLength(1);
      expect(cmds.filter((c) => c.type === 'Z')).toHaveLength(1);
      for (const v of coords(cmds)) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('2 点の水平線: 輪郭の外接矩形は 線長 + 幅 × 幅', () => {
    const cmds = buildOutline(
      [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
      ],
      [20, 20],
    );
    const xs = coords(cmds).filter((_, i) => i % 2 === 0);
    const ys = coords(cmds).filter((_, i) => i % 2 === 1);
    expect(Math.min(...xs)).toBeCloseTo(90, 1);
    expect(Math.max(...xs)).toBeCloseTo(210, 1);
    expect(Math.min(...ys)).toBeCloseTo(90, 1);
    expect(Math.max(...ys)).toBeCloseTo(110, 1);
  });

  it('座標が一致する連続点 (長さ 0 の区間) があっても NaN を出さない', () => {
    const cmds = buildOutline(
      [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 50, y: 0 },
      ],
      [10, 10, 10],
    );
    expect(isClosedOutline(cmds)).toBe(true);
    for (const v of coords(cmds)) expect(Number.isFinite(v)).toBe(true);
  });

  it('急なヘアピンでも閉じており、内側の折り返しが幅を大きく超えて飛び出さない', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 0, y: 4 },
    ];
    const cmds = buildOutline(pts, [30, 30, 30]);
    expect(isClosedOutline(cmds)).toBe(true);
    const all = coords(cmds);
    for (const v of all) expect(Number.isFinite(v)).toBe(true);
    // 中心線の外接 (−15..55, −15..19) に収まる
    const xs = all.filter((_, i) => i % 2 === 0);
    const ys = all.filter((_, i) => i % 2 === 1);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-16);
    expect(Math.max(...xs)).toBeLessThanOrEqual(56);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-16);
    expect(Math.max(...ys)).toBeLessThanOrEqual(20);
  });
});
