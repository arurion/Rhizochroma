import { describe, expect, it } from 'vitest';
import { computeWidths } from './dynamics';
import { makeStrokeOptions } from './options';
import { buildStrokeOutline } from './pipeline';
import { bendFalloff, bendRaw, distanceToPolyline, pickHandleIndices, translateRaw } from './pathEdit';
import { cumulativeLength, pinWidths } from './sketchEdit';
import { hasPinnedWidths, isClosedOutline, type RawPoint } from './types';

const opts = makeStrokeOptions('Velvet', { baseWidth: 12, smoothing: 1, canvasPx: 1000 });
function line(n = 21): RawPoint[] {
  let t = 0;
  return Array.from({ length: n }, (_, i) => {
    t += 60 - i * 2;
    return { x: i * 50, y: 500, t };
  });
}

describe('translateRaw', () => {
  it('全点を (dx, dy) 動かし、時刻・筆圧・固定幅は変えない。入力は変更しない', () => {
    const raw = pinWidths(line().map((p, i) => (i === 3 ? { ...p, p: 0.4 } : p)), opts);
    const copy = JSON.parse(JSON.stringify(raw));
    const out = translateRaw(raw, 25, -40);
    expect(raw).toEqual(copy);
    out.forEach((p, i) => {
      expect(p.x).toBe(raw[i]!.x + 25);
      expect(p.y).toBe(raw[i]!.y - 40);
      expect(p.t).toBe(raw[i]!.t);
      expect(p.w).toBe(raw[i]!.w);
      expect(p.p).toBe(raw[i]!.p);
    });
  });

  it('動かしても太さの形は同じ (固定していない線でも、輪郭は同じ形のまま平行移動)', () => {
    const raw = line();
    const a = buildStrokeOutline(raw, opts);
    const b = buildStrokeOutline(translateRaw(raw, 30, 20), opts);
    expect(b).toHaveLength(a.length);
    a.forEach((c, i) => {
      const d = b[i]!;
      if (c.type === 'Z') return expect(d.type).toBe('Z');
      expect(d.type).toBe(c.type);
      if (c.type === 'C' && d.type === 'C') {
        expect(d.cp1x - c.cp1x).toBeCloseTo(30, 6);
        expect(d.y - c.y).toBeCloseTo(20, 6);
      } else if (c.type !== 'C' && d.type !== 'Z' && d.type !== 'C') {
        expect(d.x - c.x).toBeCloseTo(30, 6);
        expect(d.y - c.y).toBeCloseTo(20, 6);
      }
    });
  });

  it('非有限の移動量は何も動かさない', () => {
    const raw = line();
    expect(translateRaw(raw, Number.NaN, 5)).toEqual(raw);
  });
});

describe('pickHandleIndices', () => {
  it('始点と終点を含み、昇順・重複なし、最大数以下。点が少なければ空', () => {
    const idx = pickHandleIndices(line());
    expect(idx[0]).toBe(0);
    expect(idx[idx.length - 1]).toBe(20);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(new Set(idx).size).toBe(idx.length);
    expect(idx.length).toBeLessThanOrEqual(9);
    expect(idx.length).toBeGreaterThanOrEqual(3);
    expect(pickHandleIndices([{ x: 0, y: 0, t: 0 }])).toEqual([]);
    expect(pickHandleIndices([])).toEqual([]);
  });

  it('ほぼ等間隔 (弧長) に選ぶ。短い線では少なく、最大数を超えない', () => {
    const idx = pickHandleIndices(line());
    const S = cumulativeLength(line());
    const gaps = idx.slice(1).map((v, k) => S[v]! - S[idx[k]!]!);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(60); // 点の間隔 (50) 程度のばらつき
    expect(pickHandleIndices(line(3)).length).toBe(2); // 長さ 100 → 始点と終点だけ
    expect(pickHandleIndices(line(), { maxCount: 4 }).length).toBeLessThanOrEqual(4);
  });
});

describe('bendFalloff', () => {
  it('0 で 1、半径で 0、単調に減り、半径の外は 0。端で傾き 0 (滑らか)', () => {
    expect(bendFalloff(0, 100)).toBe(1);
    expect(bendFalloff(100, 100)).toBe(0);
    expect(bendFalloff(250, 100)).toBe(0);
    expect(bendFalloff(-50, 100)).toBeCloseTo(0.5, 9);
    let prev = 1;
    for (let d = 1; d <= 100; d++) {
      const v = bendFalloff(d, 100);
      expect(v).toBeLessThanOrEqual(prev + 1e-12);
      prev = v;
    }
    expect(1 - bendFalloff(1, 100)).toBeLessThan(1e-3); // 0 付近は平ら
    expect(bendFalloff(99, 100)).toBeLessThan(1e-3); // 半径付近も平ら
  });
});

describe('bendRaw (針金曲げ・ソフト追従)', () => {
  it('動かした点はちょうど (dx, dy) 動き、遠い点は動かない。間の点は滑らかに追従する', () => {
    const raw = line();
    const out = bendRaw(raw, opts, 10, 0, 100)!; // x=500 を下へ 100
    expect(out[10]!.y).toBe(600);
    expect(out[0]!.y).toBe(500);
    expect(out[20]!.y).toBe(500);
    // 動き量は、動かした点からの距離に対して単調に小さくなる (トゲにならない)
    const moves = out.map((p) => p.y - 500);
    for (let i = 10; i < 20; i++) expect(moves[i + 1]!).toBeLessThanOrEqual(moves[i]! + 1e-9);
    for (let i = 10; i > 0; i--) expect(moves[i - 1]!).toBeLessThanOrEqual(moves[i]! + 1e-9);
    expect(moves[9]!).toBeGreaterThan(0); // 前後の点も追従している
    expect(moves[11]!).toBeGreaterThan(0);
    expect(out.every((p, i) => p.x === raw[i]!.x)).toBe(true); // x は動かしていない
  });

  it('編集前の太さが w に固定される (動かして速度が変わっても太さが変わらない)', () => {
    const raw = line();
    const before = computeWidths(raw, opts, { final: true });
    const out = bendRaw(raw, opts, 10, 0, 100)!;
    expect(hasPinnedWidths(out)).toBe(true);
    expect(out.map((p) => p.w)).toEqual(before);
    // 固定しなければ、同じ移動で幅が変わってしまうことの確認 (固定の意味)
    const naive = raw.map((p, i) => (i === 10 ? { ...p, y: p.y + 100 } : p));
    expect(computeWidths(naive, opts, { final: true })).not.toEqual(before);
    expect(computeWidths(out, opts, { final: true })).toEqual(before);
  });

  it('端の点を動かしても、遠い側は動かない。時刻は変わらない。入力は変更しない', () => {
    const raw = line();
    const copy = JSON.parse(JSON.stringify(raw));
    const out = bendRaw(raw, opts, 0, -30, 40)!;
    expect(raw).toEqual(copy);
    expect(out[0]!.x).toBe(-30);
    expect(out[0]!.y).toBe(540);
    expect(out[20]!.x).toBe(raw[20]!.x);
    out.forEach((p, i) => expect(p.t).toBe(raw[i]!.t));
  });

  it('曲げたあとも閉じた輪郭が作れる', () => {
    const out = bendRaw(line(), opts, 7, 20, -120)!;
    expect(isClosedOutline(buildStrokeOutline(out, opts, { final: true, simplify: true }))).toBe(true);
  });

  it('範囲外の添字・点が足りない・非有限は null。0 移動は形が変わらない', () => {
    const raw = line();
    expect(bendRaw(raw, opts, -1, 1, 1)).toBeNull();
    expect(bendRaw(raw, opts, 21, 1, 1)).toBeNull();
    expect(bendRaw(raw, opts, 1.5, 1, 1)).toBeNull();
    expect(bendRaw([raw[0]!], opts, 0, 1, 1)).toBeNull();
    expect(bendRaw(raw, opts, 3, Number.NaN, 1)).toBeNull();
    const same = bendRaw(raw, opts, 5, 0, 0)!;
    expect(same.map((p) => [p.x, p.y])).toEqual(raw.map((p) => [p.x, p.y]));
  });

  it('追従の半径は全長に比例する (長い線ほど広く、短い線でも最小半径は保つ)', () => {
    const long = bendRaw(line(), opts, 10, 0, 100, { radiusRatio: 0.6 })!;
    const short = bendRaw(line(), opts, 10, 0, 100, { radiusRatio: 0.1 })!;
    expect(long[6]!.y - 500).toBeGreaterThan(short[6]!.y - 500);
    const tiny = bendRaw(line(3), opts, 1, 0, 50)!; // 全長 100 → 0.3 × 100 = 30 < 最小 60
    expect(tiny[0]!.y - 500).toBeGreaterThan(0); // 最小半径 60 > 50 (隣の点まで) なので追従する
  });
});

describe('distanceToPolyline', () => {
  it('線分への最短距離。端の外は端点までの距離。点が無ければ Infinity', () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
    expect(distanceToPolyline(pts, { x: 50, y: 30 })).toBe(30);
    expect(distanceToPolyline(pts, { x: 130, y: 50 })).toBe(30);
    expect(distanceToPolyline(pts, { x: -30, y: -40 })).toBe(50);
    expect(distanceToPolyline(pts, { x: 100, y: 100 })).toBe(0);
    expect(distanceToPolyline([], { x: 1, y: 1 })).toBe(Infinity);
    expect(distanceToPolyline([{ x: 3, y: 4 }], { x: 0, y: 0 })).toBe(5);
  });
});
