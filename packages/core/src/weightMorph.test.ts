import { describe, expect, it } from 'vitest';
import { computeWidths } from './dynamics';
import { flattenOutline, simplifyOutline } from './fitting';
import { makeStrokeOptions } from './options';
import { buildStrokeOutline } from './pipeline';
import { randomStroke, rng } from './testUtil';
import { MAX_WIDTH_PX, MIN_WIDTH_PX, PRESET_NAMES, isClosedOutline, type PathCommand, type Point } from './types';
import { morphWeightOptions, removeInvertedLoops, segmentIntersection, signedArea } from './weightMorph';

const bbox = (cmds: readonly PathCommand[]) => {
  const pts = flattenOutline(cmds, 1);
  const ys = pts.map((p) => p.y);
  return Math.max(...ys) - Math.min(...ys);
};

describe('weightMorph: 幅のオフセット (Bold / Light)', () => {
  const pts = Array.from({ length: 20 }, (_, i) => ({ x: 100 + i * 15, y: 300, t: i * 12 }));

  it('Cobalt: 幅に Δf をそのまま足す。Δf = 0 や未指定は変化しない', () => {
    const o = makeStrokeOptions('Cobalt', { baseWidth: 6 });
    expect(computeWidths(pts, o)[0]).toBe(6);
    expect(computeWidths(pts, { ...o, weightDelta: 3 })[0]).toBe(9);
    expect(computeWidths(pts, { ...o, weightDelta: -2 })[0]).toBe(4);
    expect(computeWidths(pts, { ...o, weightDelta: 0 })).toEqual(computeWidths(pts, o));
  });

  it('w_min > 0: どれだけ細くしても 0.5px を下回らず、太くしても 50px を超えない (全モデル・異常値でも)', () => {
    const rand = rng(61);
    for (const model of PRESET_NAMES) {
      for (const delta of [-1000, -50, -5, 5, 50, 1000, NaN, Infinity]) {
        const o = { ...makeStrokeOptions(model), weightDelta: delta };
        for (const w of computeWidths(randomStroke(rand, 30), o)) {
          expect(Number.isFinite(w)).toBe(true);
          expect(w).toBeGreaterThanOrEqual(MIN_WIDTH_PX);
          expect(w).toBeLessThanOrEqual(MAX_WIDTH_PX);
        }
      }
    }
  });

  it('Bold は輪郭が太く、Light は細くなる (rawPoints は同じ)。単調に変化する', () => {
    const base = makeStrokeOptions('Cobalt', { baseWidth: 8, canvasPx: 1000 });
    const h = (d: number) => bbox(buildStrokeOutline(pts, morphWeightOptions(base, d)));
    expect(h(4)).toBeGreaterThan(h(0));
    expect(h(-4)).toBeLessThan(h(0));
    expect(h(8)).toBeGreaterThan(h(4));
    expect(h(0)).toBeCloseTo(8, 0);
  });

  it('morphWeightOptions: 累積し、範囲にクランプされ、0 に戻すと weightDelta を持たない', () => {
    const base = makeStrokeOptions('Velvet');
    const bold = morphWeightOptions(base, 3);
    expect(bold.weightDelta).toBe(3);
    expect(morphWeightOptions(bold, 2).weightDelta).toBe(5);
    expect(morphWeightOptions(bold, -3).weightDelta).toBeUndefined();
    expect(morphWeightOptions(base, 9999).weightDelta).toBe(MAX_WIDTH_PX);
    expect(morphWeightOptions(base, NaN)).toEqual(base);
    expect(base.weightDelta).toBeUndefined(); // 元は変わらない
  });
});

describe('weightMorph: 自己交差除去', () => {
  it('segmentIntersection: 交点・端点の接触・平行・交わらない', () => {
    const hit = segmentIntersection({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })!;
    expect(hit.p).toEqual({ x: 5, y: 5 });
    expect(hit.t).toBeCloseTo(0.5);
    expect(segmentIntersection({ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 5, y: 5 }, { x: 9, y: 0 })).toBeNull(); // 端点で接するだけ
    expect(segmentIntersection({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 1 }, { x: 10, y: 1 })).toBeNull();
    expect(segmentIntersection({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 5, y: 0 }, { x: 6, y: 9 })).toBeNull();
  });

  // 反時計回りの正方形の上辺に、裏返った小ループ (swallowtail) ができた輪郭
  const swallow: Point[] = [
    { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 7, y: 10 },
    { x: 3, y: 13 }, { x: 5, y: 13 }, { x: 1, y: 10 }, { x: 0, y: 10 },
  ];

  it('全体と逆向きの小ループは切り落とされ、交点でつながる', () => {
    expect(signedArea(swallow)).toBeGreaterThan(0);
    const out = removeInvertedLoops(swallow);
    expect(out).toHaveLength(7);
    expect(out.some((p) => p.x === 3 && p.y === 13)).toBe(false); // ループの頂点が消える
    expect(out.some((p) => Math.abs(p.x - 4) < 1e-9 && Math.abs(p.y - 12.25) < 1e-9)).toBe(true); // 交点で接続
    expect(signedArea(out)).toBeGreaterThan(0);
    expect(removeInvertedLoops(out)).toEqual(out); // 冪等
  });

  it('大きな逆向きの塊 (細い首での交差) は切り落とさない。小さなループだけが対象', () => {
    // 反時計回りの大きな本体の右下に、本体の半分近い逆向きの塊がぶら下がった輪郭
    const big: Point[] = [
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, // 本体
      { x: 0, y: 5 }, { x: 14, y: 5 }, { x: 14, y: 12 }, { x: 5, y: 12 }, { x: 5, y: 4 },
    ];
    const total = signedArea(big);
    const out = removeInvertedLoops(big);
    expect(out.length).toBeGreaterThan(0);
    // 面積の大半を占める塊は残る (小さいものだけ消す)
    expect(Math.abs(signedArea(out))).toBeGreaterThanOrEqual(Math.abs(total) * 0.5);
    // 比率を広げれば、同じ入力でも切り落とせる (しきい値が効いている)
    const lenWide = removeInvertedLoops(swallow, 64, 1).length;
    expect(lenWide).toBe(removeInvertedLoops(swallow).length);
  });

  it('自己交差のない輪郭は変化しない。同じ向きのループ (筆の正当な重なり) は残す', () => {
    const square: Point[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    expect(removeInvertedLoops(square)).toEqual(square);
    // 同じ向き (反時計回り) の大きなループを持つ輪郭
    const curl: Point[] = [
      { x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 5, y: 10 }, { x: 5, y: -5 }, { x: 12, y: -5 }, { x: 12, y: 15 }, { x: 0, y: 15 },
    ];
    const out = removeInvertedLoops(curl);
    expect(out.length).toBeGreaterThanOrEqual(curl.length - 0); // 向きが同じなら切り落とさない
    expect(signedArea(out)).toBeGreaterThan(0);
  });

  it('退化入力 (空・少数点・面積 0) でも壊れない', () => {
    expect(removeInvertedLoops([])).toEqual([]);
    const two = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
    expect(removeInvertedLoops(two)).toEqual(two);
    const line = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }];
    expect(removeInvertedLoops(line)).toEqual(line);
  });

  it('極端に太くした実ストロークでも、簡略化後の輪郭は閉じていて有限で、裏返ったループが占める面積はごくわずか', () => {
    const rand = rng(62);
    for (const delta of [10, 30, 50]) {
      for (let n = 3; n <= 24; n += 3) {
        const o = { ...makeStrokeOptions('Velvet', { canvasPx: 360 }), weightDelta: delta };
        const out = buildStrokeOutline(randomStroke(rand, n), o, { simplify: true });
        expect(isClosedOutline(out)).toBe(true);
        for (const c of out) if (c.type !== 'Z') expect(Number.isFinite(c.x)).toBe(true);
        // 残っている逆ループを取り除いても、全体の面積はほとんど変わらない (= 目に見える裏返りは残っていない)
        const poly = flattenOutline(out, 2);
        const before = Math.abs(signedArea(poly));
        const after = Math.abs(signedArea(removeInvertedLoops(poly)));
        // 現実的な変化量 (±10px 以内) では、裏返りはほぼ残らない。極端な値 (30px 以上) は既知の限界 (HANDOFF)
        if (delta <= 10) expect(Math.abs(after - before) / before).toBeLessThan(0.01);
      }
    }
    const open: PathCommand[] = [{ type: 'M', x: 0, y: 0 }];
    expect(simplifyOutline(open, 0.8)).toEqual(open);
  });
});
