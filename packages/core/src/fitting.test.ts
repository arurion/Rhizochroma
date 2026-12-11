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

describe('fitClosedPolygon: 制御点の暴走ガード (実機の「謎の線」の回帰)', () => {
  /** 決定的な疑似乱数 */
  const lcg = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

  /** 急な折り返し (ほぼ 180°) と微小な歩幅が混ざった、閉じた多角形 */
  function jagged(rand: () => number, n: number): Point[] {
    const pts: Point[] = [];
    let x = 500;
    let y = 500;
    let a = rand() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      pts.push({ x, y });
      const hairpin = rand() < 0.25;
      a += hairpin ? Math.PI + (rand() - 0.5) * 0.4 : (rand() - 0.5) * 1.2;
      const step = rand() < 0.4 ? 0.3 + rand() * 2 : 2 + rand() * 20;
      x += Math.cos(a) * step;
      y += Math.sin(a) * step;
    }
    return pts;
  }

  it('どの C も、制御点ハンドルの長さが弦長の 2 倍以内 (発散した連立方程式の解を使わない)', () => {
    const rand = lcg(12345);
    let curves = 0;
    for (let k = 0; k < 400; k++) {
      const out = fitClosedPolygon(jagged(rand, 20 + Math.floor(rand() * 100)), 0.8);
      let cur: Point | null = null;
      for (const c of out) {
        if (c.type === 'M' || c.type === 'L') cur = { x: c.x, y: c.y };
        else if (c.type === 'C' && cur) {
          const chord = Math.hypot(c.x - cur.x, c.y - cur.y);
          const h1 = Math.hypot(c.cp1x - cur.x, c.cp1y - cur.y);
          const h2 = Math.hypot(c.cp2x - c.x, c.cp2y - c.y);
          expect(h1).toBeLessThanOrEqual(2 * chord + 0.01);
          expect(h2).toBeLessThanOrEqual(2 * chord + 0.01);
          curves++;
          cur = { x: c.x, y: c.y };
        }
      }
    }
    expect(curves).toBeGreaterThan(1000); // 十分な数の曲線を検査している
  });

  it('制御点が入力の外接矩形から大きくはみ出さない (画面外へ吹っ飛ばない)', () => {
    const rand = lcg(777);
    for (let k = 0; k < 200; k++) {
      const poly = jagged(rand, 30 + Math.floor(rand() * 80));
      const xs = poly.map((p) => p.x);
      const ys = poly.map((p) => p.y);
      const diag = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      const lim = 2 * diag + 1; // 弦長は外接矩形の対角線以下なので、ハンドルは 2 倍以内
      for (const c of fitClosedPolygon(poly, 0.8)) {
        if (c.type !== 'C') continue;
        for (const [px, py] of [[c.cp1x, c.cp1y], [c.cp2x, c.cp2y]] as const) {
          expect(px).toBeGreaterThanOrEqual(Math.min(...xs) - lim);
          expect(px).toBeLessThanOrEqual(Math.max(...xs) + lim);
          expect(py).toBeGreaterThanOrEqual(Math.min(...ys) - lim);
          expect(py).toBeLessThanOrEqual(Math.max(...ys) + lim);
        }
      }
    }
  });

  it('実機の区間 (始点 (746.78, 565.99)・終点 (738.32, 559.00)、弦長 約 11) を含む折り返しでも、ハンドルは弦長の 2 倍以内', () => {
    // 弦長 11 の区間の両側へ、鋭く折り返す点列をつなぐ
    const poly: Point[] = [
      { x: 700, y: 540 }, { x: 724, y: 548 }, { x: 746.78, y: 565.99 }, { x: 744, y: 563 }, { x: 741, y: 561 },
      { x: 738.32, y: 559 }, { x: 726, y: 566 }, { x: 710, y: 575 }, { x: 690, y: 560 }, { x: 680, y: 545 },
    ];
    for (const c of (() => {
      const out = fitClosedPolygon(poly, 0.8);
      return out.map((cmd, i) => ({ cmd, prev: out[i - 1] }));
    })()) {
      if (c.cmd.type !== 'C' || !c.prev || c.prev.type === 'Z') continue;
      const e = c.prev as { x: number; y: number };
      const chord = Math.hypot(c.cmd.x - e.x, c.cmd.y - e.y);
      expect(Math.hypot(c.cmd.cp1x - e.x, c.cmd.cp1y - e.y)).toBeLessThanOrEqual(2 * chord + 0.01);
      expect(Math.hypot(c.cmd.cp2x - c.cmd.x, c.cmd.cp2y - c.cmd.y)).toBeLessThanOrEqual(2 * chord + 0.01);
    }
  });

  it('なめらかな曲線 (円) のフィッティングは従来どおり少ない点数で収まる (ガードが過剰に効かない)', () => {
    const circle = Array.from({ length: 120 }, (_, i) => ({ x: 500 + 100 * Math.cos((i / 120) * Math.PI * 2), y: 500 + 100 * Math.sin((i / 120) * Math.PI * 2) }));
    const out = fitClosedPolygon(circle, 0.8);
    expect(out.filter((c) => c.type === 'C').length).toBeLessThanOrEqual(8);
  });
});
