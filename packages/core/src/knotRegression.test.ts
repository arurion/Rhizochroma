import { describe, expect, it } from 'vitest';
import { makeStrokeOptions } from './options';
import { buildStrokeOutline } from './pipeline';
import type { PathCommand, Point, RawPoint } from './types';
import { isSimpleLoop, perimeter, removeInvertedLoops, signedArea } from './weightMorph';

/**
 * 縦線 → 左下へ半径 r の弧で回る → 最初の線と交差して右へ抜ける、一筆書きの小さな囲み (結び目) の中心線。
 * 実機 (Cobalt ペン) の不具合の再現用: 交点から先のループに外周 (負の面積) と結び目の穴 (正の面積) が両方入り、
 * 符号つき面積が相殺して、後半が「小さな逆ループ」と誤判定されて切り落とされた。
 */
function knot(r: number, tail: number, exitDeg: number): RawPoint[] {
  const P: [number, number][] = [];
  const x0 = 520;
  for (let y = 200; y <= 420; y += 20) P.push([x0, y]);
  const cx = x0 - r;
  const cy = 440;
  for (let a = 0; a <= 270 + exitDeg; a += 15) {
    const th = (a * Math.PI) / 180;
    P.push([cx + r * Math.cos(th), cy + r * Math.sin(th)]);
  }
  const last = P[P.length - 1]!;
  const dir = (-30 * Math.PI) / 180;
  for (let k = 1; k <= tail; k++) P.push([last[0] + k * 30 * Math.cos(dir), last[1] + k * 30 * Math.sin(dir)]);
  return P.map(([x, y], i) => ({ x, y, t: i * 20 }));
}
const xmax = (o: PathCommand[]): number => Math.max(...o.flatMap((c) => (c.type === 'Z' ? [] : [c.x])));

describe('囲み文字 (自己交差する一筆書き) の輪郭が、確定時に後半を切り落とされない', () => {
  it('実機の再現: 修正前は後半が交点 (x ≈ 523) で切れていた形 (r=24, 線幅 6, 出口 90°)', () => {
    const o = makeStrokeOptions('Cobalt', { baseWidth: 6, smoothing: 1, canvasPx: 1000 });
    const k = knot(24, 6, 90);
    const raw = xmax(buildStrokeOutline(k, o, { final: true }));
    const simp = xmax(buildStrokeOutline(k, o, { final: true, simplify: true }));
    expect(raw).toBeGreaterThan(670); // 後半は x = 678 付近まで伸びている
    expect(simp).toBeGreaterThan(raw - 3); // 簡略化後も、元の x の最大値付近まで輪郭が保たれる
  });

  it('ループの半径・線幅・出口の角度・尾の長さを振った 360 通りすべてで、後半が切り落とされない', () => {
    let worst = 0;
    for (const r of [18, 24, 30, 40, 55, 70])
      for (const base of [6, 10, 14, 20, 30])
        for (const exitDeg of [30, 60, 90, 120])
          for (const tail of [2, 4, 6]) {
            const o = makeStrokeOptions('Cobalt', { baseWidth: base, smoothing: 1, canvasPx: 1000 });
            const k = knot(r, tail, exitDeg);
            const raw = xmax(buildStrokeOutline(k, o, { final: true }));
            const simp = xmax(buildStrokeOutline(k, o, { final: true, simplify: true }));
            worst = Math.max(worst, raw - simp);
          }
    expect(worst).toBeLessThan(3); // 簡略化の許容誤差の範囲 (修正前は最大 約 155 EM 欠けた)
  });
});

/** 反時計回りの円 (n 角形) の、頂点 k..k+m の並びを逆にして、交差する小さな裏返りループを作る */
function twistedCircle(n: number, k: number, m: number): Point[] {
  const pts = Array.from({ length: n }, (_, i) => ({ x: 100 * Math.cos((2 * Math.PI * i) / n), y: 100 * Math.sin((2 * Math.PI * i) / n) }));
  const run = pts.slice(k, k + m + 1).reverse();
  return [...pts.slice(0, k), ...run, ...pts.slice(k + m + 1)];
}

describe('removeInvertedLoops: 局所的で小さな裏返りだけを切り落とす', () => {
  it('小さな裏返りループ (8 頂点 / 200) は、これまでどおり取り除かれ、元の円の形に戻る', () => {
    const poly = twistedCircle(200, 10, 6);
    const out = removeInvertedLoops(poly);
    expect(out.length).toBeLessThan(poly.length);
    expect(isSimpleLoop(out)).toBe(true);
    expect(signedArea(out)).toBeGreaterThan(0.95 * signedArea(twistedCircle(200, 10, 0)));
  });

  it('頂点数の上限: ループの頂点数が max(4, 全体の割合) を超えるものは残す', () => {
    const poly = twistedCircle(200, 10, 6);
    expect(removeInvertedLoops(poly, 64, 0.1, { maxVertexRatio: 0.02 })).toEqual(poly); // 上限 max(4, 4) = 4 < 8
    expect(removeInvertedLoops(poly, 64, 0.1, { maxVertexRatio: 0.05 }).length).toBeLessThan(poly.length); // 上限 10 >= 8
  });

  it('周長の上限: ループの周長が全体の 15% を超えるものは残す (面積が相殺しても周長はごまかせない)', () => {
    const poly = twistedCircle(200, 10, 6);
    expect(removeInvertedLoops(poly, 64, 0.1, { maxPerimeterRatio: 0.001 })).toEqual(poly);
    expect(removeInvertedLoops(poly, 64, 0.1, { maxPerimeterRatio: 0.15 }).length).toBeLessThan(poly.length);
  });

  it('大きさの上限: ループの外接矩形の長い方の辺が maxSize を超えるものは残す', () => {
    const poly = twistedCircle(200, 10, 6);
    expect(removeInvertedLoops(poly, 64, 0.1, { maxSize: 1 })).toEqual(poly);
    expect(removeInvertedLoops(poly, 64, 0.1, { maxSize: 1000 }).length).toBeLessThan(poly.length);
  });

  it('面積比の上限も従来どおり効く (大きな裏返りは残す)', () => {
    const poly = twistedCircle(60, 10, 25); // 半分近くを逆にした大きな塊
    expect(removeInvertedLoops(poly)).toEqual(poly);
  });

  it('入力は変更しない。交差が無ければそのまま', () => {
    const circle = twistedCircle(200, 10, 0);
    const copy = JSON.parse(JSON.stringify(circle));
    expect(removeInvertedLoops(circle)).toEqual(circle);
    expect(circle).toEqual(copy);
  });
});

describe('補助関数', () => {
  it('perimeter: 閉じた折れ線の周長', () => {
    expect(perimeter([{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }])).toBe(12);
    expect(perimeter([])).toBe(0);
  });
  it('isSimpleLoop: 正方形は単純、蝶ネクタイ (自己交差) は単純でない。3 点未満は false', () => {
    expect(isSimpleLoop([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }])).toBe(true);
    expect(isSimpleLoop([{ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 4, y: 0 }, { x: 0, y: 4 }])).toBe(false);
    expect(isSimpleLoop([{ x: 0, y: 0 }, { x: 4, y: 4 }])).toBe(false);
  });
});
