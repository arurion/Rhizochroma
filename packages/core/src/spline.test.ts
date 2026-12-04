import { describe, expect, it } from 'vitest';
import { catmullRomSegments, isCollinear, sampleCenterline } from './spline';

describe('spline', () => {
  it('Lean 定理2: 一直線上の入力ではオーバーシュートしない (制御点 = 端点)', () => {
    const pts = [0, 10, 20, 30, 45].map((x) => ({ x, y: 7 }));
    for (const s of catmullRomSegments(pts)) {
      expect(s.c1).toEqual(s.p0);
      expect(s.c2).toEqual(s.p1);
    }
    const { points } = sampleCenterline(pts, pts.map(() => 10));
    for (const p of points) expect(p.y).toBe(7);
  });

  it('非共線では C1 = P1 + (P2−P0)/6, C2 = P2 − (P3−P1)/6', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 10 },
      { x: 30, y: 10 },
    ];
    const segs = catmullRomSegments(pts);
    const mid = segs[1]!;
    expect(mid.c1.x).toBeCloseTo(10 + 20 / 6);
    expect(mid.c1.y).toBeCloseTo(0 + 10 / 6);
    expect(mid.c2.x).toBeCloseTo(20 - 20 / 6);
    expect(mid.c2.y).toBeCloseTo(10 - 10 / 6);
  });

  it('isCollinear: 同一点・ほぼ一直線は共線、明確な折れは非共線', () => {
    const a = { x: 0, y: 0 };
    expect(isCollinear(a, a, a)).toBe(true);
    expect(isCollinear(a, { x: 5, y: 5 }, { x: 10, y: 10 })).toBe(true);
    expect(isCollinear(a, { x: 5, y: 0 }, { x: 10, y: 10 })).toBe(false);
  });

  it('補間後も入力点をすべて通り、幅は端で一致する', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 50, y: 30 },
      { x: 100, y: 0 },
    ];
    const { points, widths } = sampleCenterline(pts, [10, 20, 30], 4);
    expect(points[0]).toEqual(pts[0]);
    expect(points[points.length - 1]).toEqual(pts[2]);
    expect(points).toContainEqual(pts[1]);
    expect(widths[0]).toBe(10);
    expect(widths[widths.length - 1]).toBe(30);
    expect(points.length).toBe(widths.length);
  });

  it('空・1 点でも壊れない', () => {
    expect(sampleCenterline([], [])).toEqual({ points: [], widths: [] });
    expect(sampleCenterline([{ x: 1, y: 2 }], [5]).points).toHaveLength(1);
    expect(catmullRomSegments([{ x: 1, y: 2 }])).toEqual([]);
  });
});
