import { describe, expect, it } from 'vitest';
import { computeWidths } from './dynamics';
import { filterPoints } from './filter';
import { makeStrokeOptions } from './options';
import { buildStrokeOutline } from './pipeline';
import { cumulativeLength, interpolateAt, nearestArcLength, pinWidths, sketchEdit } from './sketchEdit';
import { MAX_WIDTH_PX, MIN_WIDTH_PX, hasPinnedWidths, isClosedOutline, type RawPoint } from './types';

const opts = (model: 'Velvet' | 'Cobalt' | 'Rococo' = 'Velvet') => makeStrokeOptions(model, { baseWidth: 12, smoothing: 1, canvasPx: 1000 });

/** x: 0..1000 を 50 刻み、y = 500。だんだん速くなる (時間間隔が縮む) ので Velvet の幅が変化する。 */
function line(): RawPoint[] {
  let t = 0;
  return Array.from({ length: 21 }, (_, i) => {
    t += 60 - i * 2;
    return { x: i * 50, y: 500, t };
  });
}
const patch = (xs: number[], bulge = 80): RawPoint[] => xs.map((x, i) => ({ x, y: 500 - Math.sin((i / (xs.length - 1)) * Math.PI) * bulge, t: i * 5 }));

describe('固定幅 (RawPoint.w)', () => {
  it('全点に有限の w があるときだけ固定扱い (空・一部だけは固定ではない)', () => {
    expect(hasPinnedWidths([])).toBe(false);
    expect(hasPinnedWidths([{ x: 0, y: 0, t: 0, w: 3 }, { x: 1, y: 0, t: 1 }])).toBe(false);
    expect(hasPinnedWidths([{ x: 0, y: 0, t: 0, w: 3 }, { x: 1, y: 0, t: 1, w: Number.NaN }])).toBe(false);
    expect(hasPinnedWidths([{ x: 0, y: 0, t: 0, w: 3 }, { x: 1, y: 0, t: 1, w: 4 }])).toBe(true);
  });

  it('computeWidths: 固定幅はそのまま使う (力学モデルを使わない)。weightDelta とクランプは維持', () => {
    const o = opts();
    const pts: RawPoint[] = [{ x: 0, y: 0, t: 0, w: 5 }, { x: 10, y: 0, t: 10, w: 20 }, { x: 20, y: 0, t: 20, w: 49 }];
    expect(computeWidths(pts, o)).toEqual([5, 20, 49]);
    expect(computeWidths(pts, { ...o, weightDelta: 3 })).toEqual([8, 23, MAX_WIDTH_PX]);
    expect(computeWidths(pts, { ...o, weightDelta: -10 })).toEqual([MIN_WIDTH_PX, 10, 39]);
  });

  it('computeWidths: 一部の点にしか w が無いときは w を無視する (従来どおり)', () => {
    const o = opts();
    const raw = line();
    const partial = raw.map((p, i) => (i === 0 ? { ...p, w: 40 } : p));
    expect(computeWidths(partial, o)).toEqual(computeWidths(raw, o));
  });

  it('pinWidths: 間引き・平滑化が無ければ、計算した幅がそのまま各点へ入る', () => {
    const o = opts();
    const raw = line();
    const pinned = pinWidths(raw, o);
    const expected = computeWidths(raw, o, { final: true });
    expect(pinned.map((p) => p.w)).toEqual(expected);
    expect(pinned.map(({ w: _w, ...p }) => p)).toEqual(raw); // x, y, t は変えない
  });

  it('pinWidths: 固定しても輪郭は変わらない (Velvet, 平滑化なし)', () => {
    const o = opts();
    const raw = line();
    expect(buildStrokeOutline(pinWidths(raw, o), o)).toEqual(buildStrokeOutline(raw, o));
  });

  it('pinWidths: 平滑化・間引きがあっても、幅の形はほぼ保たれる (弧長の比で割り当て)', () => {
    const o = makeStrokeOptions('Velvet', { baseWidth: 12, smoothing: 8, canvasPx: 1000 });
    const raw = line();
    const pinned = pinWidths(raw, o);
    const filtered = filterPoints(raw, { minDist: o.minDist, smoothing: o.smoothing });
    const wf = computeWidths(filtered, o, { final: true });
    const Lf = cumulativeLength(filtered);
    const Lr = cumulativeLength(raw);
    pinned.forEach((p, i) => {
      const ref = interpolateAt(Lf.map((v) => v / Lf[Lf.length - 1]!), wf, Lr[i]! / Lr[Lr.length - 1]!);
      expect(Math.abs(p.w! - ref)).toBeLessThan(1e-9);
    });
    expect(pinned.every((p) => p.w! >= MIN_WIDTH_PX && p.w! <= MAX_WIDTH_PX)).toBe(true);
  });

  it('pinWidths: すでに固定済みなら複製を返す (冪等)。weightDelta は含めない', () => {
    const o = { ...opts(), weightDelta: 5 };
    const once = pinWidths(line(), o);
    expect(pinWidths(once, o)).toEqual(once);
    expect(once.map((p) => p.w)).toEqual(computeWidths(line(), { ...o, weightDelta: 0 }, { final: true }));
  });

  it('Rococo: 固定した幅には終端抜きを重ねない (固定時に確定済みの形を保つ)', () => {
    const o = opts('Rococo');
    const raw = line();
    const pinned = pinWidths(raw, o);
    expect(computeWidths(pinned, o)).toEqual(pinned.map((p) => p.w));
  });
});

describe('補助関数', () => {
  it('cumulativeLength / interpolateAt / nearestArcLength', () => {
    const pts = [{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 10 }];
    expect(cumulativeLength(pts)).toEqual([0, 5, 11]);
    expect(interpolateAt([0, 5, 11], [0, 10, 40], 2.5)).toBe(5);
    expect(interpolateAt([0, 5, 11], [0, 10, 40], -1)).toBe(0);
    expect(interpolateAt([0, 5, 11], [0, 10, 40], 99)).toBe(40);
    const S = cumulativeLength(pts);
    expect(nearestArcLength(pts, S, { x: 3, y: 7 })).toBeCloseTo(8, 9);
    expect(nearestArcLength(pts, S, { x: 100, y: 100 })).toBeCloseTo(11, 9); // 終点の外は終点
    expect(nearestArcLength(pts, S, { x: -50, y: -50 })).toBeCloseTo(0, 9);
  });
});

describe('sketchEdit', () => {
  const o = opts();

  it('始点・終点に最も近い弧長区間 [s0, s1] を、新しい軌跡で置き換える', () => {
    const raw = line();
    const r = sketchEdit(raw, o, patch([400, 475, 550, 625, 700]))!;
    expect(r.range[0]).toBeCloseTo(400, 6);
    expect(r.range[1]).toBeCloseTo(700, 6);
    const xs = r.rawPoints.map((p) => p.x);
    // 前: x < 400 の元の点 (0..350)、中: 新しい軌跡、後: x > 700 の元の点 (750..1000)
    expect(xs.slice(0, 8)).toEqual([0, 50, 100, 150, 200, 250, 300, 350]);
    expect(xs.slice(8, 13)).toEqual([400, 475, 550, 625, 700]);
    expect(xs.slice(13)).toEqual([750, 800, 850, 900, 950, 1000]);
    // 区間の内側にあった元の点 (450〜650) は残らない。端 (400, 700) は新しい軌跡の点に置き換わって 1 つだけ
    for (const x of [450, 500, 550, 600, 650]) expect(xs.filter((v) => v === x)).toHaveLength(x === 550 ? 1 : 0);
    expect(xs.filter((v) => v === 400)).toHaveLength(1);
    expect(xs.filter((v) => v === 700)).toHaveLength(1);
  });

  it('全点に w が固定され、前後の幅は元のまま。時刻は単調に進む', () => {
    const raw = line();
    const r = sketchEdit(raw, o, patch([400, 475, 550, 625, 700]))!;
    expect(hasPinnedWidths(r.rawPoints)).toBe(true);
    const pinned = pinWidths(raw, o);
    r.rawPoints.slice(0, 8).forEach((p, i) => expect(p.w).toBe(pinned[i]!.w));
    r.rawPoints.slice(13).forEach((p, i) => expect(p.w).toBe(pinned[i + 15]!.w)); // 750 は元の添字 15
    for (let i = 1; i < r.rawPoints.length; i++) expect(r.rawPoints[i]!.t).toBeGreaterThanOrEqual(r.rawPoints[i - 1]!.t);
    expect(r.rawPoints.every((p) => Object.values(p).every(Number.isFinite))).toBe(true);
  });

  it('新しい区間の幅は、元の区間の幅 w_old(u) を弧長比で線形補間したもの (筆の強弱を保つ)', () => {
    const raw = line();
    const pinned = pinWidths(raw, o);
    const S = cumulativeLength(pinned);
    const wOld = (s: number) => interpolateAt(S, pinned.map((p) => p.w!), s);
    // 新しい軌跡は弧長が一様でない (点の間隔がばらばら) → u は軌跡の弧長比
    const np = patch([400, 420, 600, 680, 700], 60);
    const r = sketchEdit(raw, o, np)!;
    const mid = r.rawPoints.slice(8, 13);
    const A = cumulativeLength(np);
    mid.forEach((p, i) => {
      const u = A[i]! / A[A.length - 1]!;
      expect(p.w).toBeCloseTo(wOld(400 + 300 * u), 9);
    });
    // 始点と終点では元の幅そのもの
    expect(mid[0]!.w).toBeCloseTo(wOld(400), 9);
    expect(mid[4]!.w).toBeCloseTo(wOld(700), 9);
  });

  it('新しい点の時刻は、元の区間の時間幅を弧長比で配る (区間の外の時刻は動かない)', () => {
    const raw = line();
    const r = sketchEdit(raw, o, patch([400, 500, 600, 700]))!;
    const tOld = (x: number) => interpolateAt(raw.map((p) => p.x), raw.map((p) => p.t), x);
    const mid = r.rawPoints.slice(8, 12);
    expect(mid[0]!.t).toBeCloseTo(tOld(400), 9);
    expect(mid[3]!.t).toBeCloseTo(tOld(700), 9);
    expect(r.rawPoints[7]!.t).toBe(raw[7]!.t);
    expect(r.rawPoints[12]!.t).toBe(raw[15]!.t); // 750 の点 (時間幅が足りているのでずれない)
  });

  it('向きが逆の軌跡 (終点側から描いた) は反転して同じ結果になる', () => {
    const raw = line();
    const fwd = sketchEdit(raw, o, patch([400, 475, 550, 625, 700]))!;
    const rev = sketchEdit(raw, o, [...patch([400, 475, 550, 625, 700])].reverse())!;
    expect(rev.rawPoints.map((p) => [p.x, p.y, p.w])).toEqual(fwd.rawPoints.map((p) => [p.x, p.y, p.w]));
    expect(rev.range).toEqual(fwd.range);
  });

  it('修正後も閉じた輪郭が作れる (固定幅で再構築)。入力は変更しない', () => {
    const raw = line();
    const rawCopy = JSON.parse(JSON.stringify(raw));
    const np = patch([400, 475, 550, 625, 700]);
    const npCopy = JSON.parse(JSON.stringify(np));
    const r = sketchEdit(raw, o, np)!;
    const outline = buildStrokeOutline(r.rawPoints, o, { final: true, simplify: true });
    expect(isClosedOutline(outline)).toBe(true);
    expect(raw).toEqual(rawCopy);
    expect(np).toEqual(npCopy);
  });

  it('筆圧は新しい軌跡のものを保つ (無ければ付けない)', () => {
    const np = patch([400, 475, 550, 625, 700]).map((p, i) => (i === 2 ? { ...p, p: 0.7 } : p));
    const mid = sketchEdit(line(), o, np)!.rawPoints.slice(8, 13);
    expect(mid[2]!.p).toBe(0.7);
    expect(mid[1]).not.toHaveProperty('p');
  });

  it('時間幅が 0 の区間でも、時刻は単調で後続が後ろへずれる', () => {
    const raw = line().map((p, i) => (i >= 8 && i <= 14 ? { ...p, t: line()[8]!.t } : p)); // 400..700 が同時刻
    const r = sketchEdit(raw, o, patch([400, 475, 550, 625, 700]))!;
    for (let i = 1; i < r.rawPoints.length; i++) expect(r.rawPoints[i]!.t).toBeGreaterThanOrEqual(r.rawPoints[i - 1]!.t);
    expect(r.rawPoints[r.rawPoints.length - 1]!.t).toBeGreaterThan(raw[raw.length - 1]!.t - 1e-9);
  });

  it('修正できないときは null (点が足りない / 始点と終点が同じ位置に対応する / 非有限)', () => {
    const raw = line();
    expect(sketchEdit([raw[0]!], o, patch([400, 700]))).toBeNull();
    expect(sketchEdit(raw, o, [{ x: 400, y: 500, t: 0 }])).toBeNull();
    expect(sketchEdit(raw, o, [{ x: 400, y: 500, t: 0 }, { x: 400, y: 505, t: 10 }])).toBeNull();
    expect(sketchEdit(raw, o, [{ x: Number.NaN, y: 0, t: 0 }, { x: 5, y: 5, t: 1 }])).toBeNull();
  });

  it('全体を描き直す (始点・終点が元の両端) と、点は新しい軌跡だけになる', () => {
    const np = patch([-10, 300, 700, 1010]);
    const r = sketchEdit(line(), o, np)!;
    expect(r.rawPoints.map((p) => p.x)).toEqual([-10, 300, 700, 1010]);
    expect(hasPinnedWidths(r.rawPoints)).toBe(true);
  });
});
