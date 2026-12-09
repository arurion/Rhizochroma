import { describe, expect, it } from 'vitest';
import { fitClosedPolygon, flattenOutline, simplifyOutline } from './fitting';
import { makeStrokeOptions } from './options';
import { buildStrokeOutline } from './pipeline';
import { randomStroke, rng } from './testUtil';
import { isClosedOutline, type PathCommand, type Point } from './types';
import { removeInvertedLoops } from './weightMorph';

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
function distToClosed(p: Point, poly: readonly Point[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) best = Math.min(best, distToSegment(p, poly[i]!, poly[(i + 1) % poly.length]!));
  return best;
}
/** a の全頂点から b の折れ線までの最大距離 */
function maxDeviation(a: readonly Point[], b: readonly Point[]): number {
  return Math.max(...a.map((p) => distToClosed(p, b)));
}
const types = (c: readonly PathCommand[]) => c.map((x) => x.type).join('');

function circle(r: number, n: number, cx = 500, cy = 500): Point[] {
  return Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos((2 * Math.PI * i) / n), y: cy + r * Math.sin((2 * Math.PI * i) / n) }));
}
function densifiedRect(x0: number, y0: number, x1: number, y1: number, step: number): Point[] {
  const out: Point[] = [];
  const edge = (a: Point, b: Point) => {
    const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let i = 0; i < n; i++) out.push({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n });
  };
  edge({ x: x0, y: y0 }, { x: x1, y: y0 });
  edge({ x: x1, y: y0 }, { x: x1, y: y1 });
  edge({ x: x1, y: y1 }, { x: x0, y: y1 });
  edge({ x: x0, y: y1 }, { x: x0, y: y0 });
  return out;
}

describe('fitting (Schneider)', () => {
  it('矩形: コーナーを検出し、直線区間は L の 4 辺だけになる (M L L L L Z)', () => {
    const cmds = fitClosedPolygon(densifiedRect(100, 100, 500, 300, 4), 0.8);
    expect(types(cmds)).toBe('MLLLLZ');
    const poly = flattenOutline(cmds);
    for (const p of densifiedRect(100, 100, 500, 300, 4)) expect(distToClosed(p, poly)).toBeLessThan(0.01);
  });

  it('円: 許容誤差内で少数のベジェに簡略化され、閉じている', () => {
    const src = circle(100, 240);
    const cmds = fitClosedPolygon(src, 0.8);
    expect(isClosedOutline(cmds)).toBe(true);
    expect(cmds.filter((c) => c.type === 'C').length).toBeLessThanOrEqual(8);
    expect(cmds.some((c) => c.type === 'L')).toBe(false);
    expect(maxDeviation(src, flattenOutline(cmds, 0.5))).toBeLessThanOrEqual(0.8 * 1.25);
  });

  it('許容誤差を大きくすると点数は減る (単調)', () => {
    const src = flattenOutline(buildStrokeOutline(randomStroke(rng(91), 30), makeStrokeOptions('Velvet', { canvasPx: 360 })), 2);
    const count = (tol: number) => fitClosedPolygon(src, tol).length;
    expect(count(5)).toBeLessThanOrEqual(count(0.8));
    expect(count(0.8)).toBeLessThanOrEqual(count(0.1));
  });

  it('実ストローク輪郭: 許容誤差内で忠実、かつ点数が大きく減る (全モデル)', () => {
    const rand = rng(92);
    for (const model of ['Velvet', 'Rococo', 'Meteor', 'Cobalt'] as const) {
      for (let trial = 0; trial < 6; trial++) {
        const o = makeStrokeOptions(model, { canvasPx: 360 });
        const dense = buildStrokeOutline(randomStroke(rand, 8 + trial * 6), o);
        const simple = simplifyOutline(dense, o.simplifyTolerance);
        expect(isClosedOutline(simple)).toBe(true);
        // 基準は「逆向きの小ループを除いた元の輪郭」(簡略化はそれを取り除くため)
        const fine = removeInvertedLoops(flattenOutline(dense, 0.5));
        expect(maxDeviation(fine, flattenOutline(simple, 0.5))).toBeLessThanOrEqual(o.simplifyTolerance * 1.5);
        expect(simple.length).toBeLessThan(dense.length * 0.8);
      }
    }
  });

  it('全出力が有限で、コマンドは M で始まり Z で閉じる (乱数入力)', () => {
    const rand = rng(93);
    for (let n = 1; n <= 40; n++) {
      const o = makeStrokeOptions('Meteor', { canvasPx: 500 });
      const out = buildStrokeOutline(randomStroke(rand, n), o, { simplify: true });
      expect(isClosedOutline(out)).toBe(true);
      for (const c of out) {
        if (c.type === 'Z') continue;
        const vals = c.type === 'C' ? [c.cp1x, c.cp1y, c.cp2x, c.cp2y, c.x, c.y] : [c.x, c.y];
        for (const v of vals) expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it('タップ (円) を簡略化しても円の許容誤差内に収まる', () => {
    const o = makeStrokeOptions('Cobalt', { canvasPx: 1000, baseWidth: 20 });
    const raw = [{ x: 500, y: 500, t: 0 }];
    const dense = buildStrokeOutline(raw, o);
    const simple = buildStrokeOutline(raw, o, { simplify: true });
    expect(isClosedOutline(simple)).toBe(true);
    expect(maxDeviation(flattenOutline(dense, 0.25), flattenOutline(simple, 0.25))).toBeLessThanOrEqual(0.8 * 1.25);
  });

  it('退化入力: 空・1 点・2 点・全点同一・閉じていないパスでも壊れない', () => {
    expect(fitClosedPolygon([], 0.8)).toEqual([]);
    expect(types(fitClosedPolygon([{ x: 1, y: 1 }], 0.8))).toBe('MZ');
    expect(types(fitClosedPolygon([{ x: 1, y: 1 }, { x: 5, y: 5 }], 0.8))).toBe('MLZ');
    expect(types(fitClosedPolygon(Array.from({ length: 5 }, () => ({ x: 3, y: 3 })), 0.8))).toBe('MZ');
    const open: PathCommand[] = [{ type: 'M', x: 0, y: 0 }, { type: 'L', x: 5, y: 5 }];
    expect(simplifyOutline(open, 0.8)).toEqual(open);
    expect(simplifyOutline([], 0.8)).toEqual([]);
    expect(isClosedOutline(fitClosedPolygon(circle(50, 30), NaN))).toBe(true); // 不正な許容誤差は既定値
  });

  it('決定的で、入力を変更しない', () => {
    const src = Object.freeze(circle(80, 100).map((p) => Object.freeze(p)));
    expect(fitClosedPolygon(src, 0.8)).toEqual(fitClosedPolygon(src, 0.8));
  });
});
