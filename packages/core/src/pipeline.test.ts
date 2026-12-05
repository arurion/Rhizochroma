import { describe, expect, it } from 'vitest';
import { makeStrokeOptions } from './options';
import { buildStrokeOutline } from './pipeline';
import { randomStroke, rng } from './testUtil';
import { PRESET_NAMES, isClosedOutline, type PathCommand, type RawPoint } from './types';

function bbox(cmds: readonly PathCommand[]) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const c of cmds) {
    if (c.type === 'M' || c.type === 'L') (xs.push(c.x), ys.push(c.y));
    if (c.type === 'C') (xs.push(c.x), ys.push(c.y));
  }
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

describe('pipeline', () => {
  it('生入力が空なら []', () => {
    expect(buildStrokeOutline([], makeStrokeOptions('Velvet'))).toEqual([]);
  });

  it('タップ (1 点) でも閉じた円を返す', () => {
    const cmds = buildStrokeOutline([{ x: 500, y: 500, t: 0, p: 0.5 }], makeStrokeOptions('Velvet'));
    expect(isClosedOutline(cmds)).toBe(true);
    expect(cmds.map((c) => c.type).join('')).toBe('MCCCCZ');
  });

  it('全モデル × ランダム入力 × プレビュー/確定で常に閉パス', () => {
    const rand = rng(4);
    for (const model of PRESET_NAMES) {
      for (let n = 1; n <= 30; n++) {
        for (const final of [true, false]) {
          const cmds = buildStrokeOutline(randomStroke(rand, n), makeStrokeOptions(model), { final });
          expect(isClosedOutline(cmds)).toBe(true);
        }
      }
    }
  });

  it('決定的で、入力を変更しない', () => {
    const raw: readonly RawPoint[] = Object.freeze(randomStroke(rng(5), 25).map((p) => Object.freeze(p)));
    const o = makeStrokeOptions('Meteor');
    expect(buildStrokeOutline(raw, o)).toEqual(buildStrokeOutline(raw, o));
  });

  it('options 後付け変更 (baseWidth) で同じ rawPoints から再構築できる', () => {
    const raw = randomStroke(rng(6), 20);
    const thin = buildStrokeOutline(raw, makeStrokeOptions('Cobalt', { baseWidth: 3 }));
    const thick = buildStrokeOutline(raw, makeStrokeOptions('Cobalt', { baseWidth: 30 }));
    expect(thin).not.toEqual(thick);
    expect(isClosedOutline(thin) && isClosedOutline(thick)).toBe(true);
  });

  it('実ピクセル基準: 幅は px で決まり、EM へは canvasPx で変換される (Cobalt 6px)', () => {
    // 同じ「画面上の軌跡 (px)」を、キャンバス 500px / 1000px で描いたとする
    const trajectoryPx = (c: number): RawPoint[] =>
      Array.from({ length: 30 }, (_, i) => ({
        x: ((100 + i * 5) * 1000) / c,
        y: (200 * 1000) / c,
        t: i * 10,
      }));
    for (const c of [500, 1000]) {
      const o = makeStrokeOptions('Cobalt', { canvasPx: c, smoothing: 1 });
      const box = bbox(buildStrokeOutline(trajectoryPx(c), o));
      const expectedThicknessEm = (6 * 1000) / c;
      expect(box.h).toBeCloseTo(expectedThicknessEm, 1);
    }
  });

  it('実ピクセル基準: 同じ画面上の速度なら、キャンバスの縮尺が違っても同じ描き心地 (Velvet)', () => {
    const trajectoryPx = (c: number): RawPoint[] =>
      Array.from({ length: 40 }, (_, i) => ({
        x: ((100 + i * 12) * 1000) / c,
        y: (200 * 1000) / c,
        t: i * 8, // 1500 px/s
      }));
    const hOf = (c: number) =>
      bbox(buildStrokeOutline(trajectoryPx(c), makeStrokeOptions('Velvet', { canvasPx: c, smoothing: 1 }))).h * (c / 1000);
    // EM → px に戻した太さは、縮尺によらずほぼ一致する
    expect(hOf(360)).toBeCloseTo(hOf(1000), 1);
  });

  it('最小距離間引きは px 基準 (1.0px): 縮小キャンバスでは EM 距離が大きくても間引かれる', () => {
    // canvasPx = 250 → 1px = 4 EM。EM で 3 離れた点 (= 0.75px) は間引かれる
    const raw: RawPoint[] = [
      { x: 100, y: 100, t: 0 },
      { x: 103, y: 100, t: 10 },
      { x: 120, y: 100, t: 20 },
    ];
    const o = makeStrokeOptions('Cobalt', { canvasPx: 250, smoothing: 1 });
    const twoPoint = buildStrokeOutline([raw[0]!, raw[2]!], o);
    expect(buildStrokeOutline(raw, o)).toEqual(twoPoint);
  });
});
