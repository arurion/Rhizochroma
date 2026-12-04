import { describe, expect, it } from 'vitest';
import { buildStrokeOutline } from './pipeline';
import { randomStroke, rng } from './testUtil';
import { DEFAULT_STROKE_OPTIONS, PRESET_NAMES, isClosedOutline, type RawPoint } from './types';

const opts = DEFAULT_STROKE_OPTIONS;

describe('pipeline', () => {
  it('生入力が空なら []', () => {
    expect(buildStrokeOutline([], 'Velvet', opts)).toEqual([]);
  });

  it('タップ (1 点) でも閉じた円を返す', () => {
    const cmds = buildStrokeOutline([{ x: 500, y: 500, t: 0, p: 0.5 }], 'Velvet', opts);
    expect(isClosedOutline(cmds)).toBe(true);
    expect(cmds.map((c) => c.type).join('')).toBe('MCCCCZ');
  });

  it('全プリセット × ランダム入力で常に閉パス', () => {
    const rand = rng(4);
    for (const preset of PRESET_NAMES) {
      for (let n = 1; n <= 30; n++) {
        const cmds = buildStrokeOutline(randomStroke(rand, n), preset, opts);
        expect(isClosedOutline(cmds)).toBe(true);
      }
    }
  });

  it('決定的で、入力を変更しない', () => {
    const raw: readonly RawPoint[] = Object.freeze(randomStroke(rng(5), 25).map((p) => Object.freeze(p)));
    const a = buildStrokeOutline(raw, 'Meteor', opts);
    const b = buildStrokeOutline(raw, 'Meteor', opts);
    expect(a).toEqual(b);
  });

  it('options 後付け変更 (baseWidth) で同じ rawPoints から再構築できる', () => {
    const raw = randomStroke(rng(6), 20);
    const thin = buildStrokeOutline(raw, 'Cobalt', { ...opts, baseWidth: 10 });
    const thick = buildStrokeOutline(raw, 'Cobalt', { ...opts, baseWidth: 60 });
    expect(thin).not.toEqual(thick);
    expect(isClosedOutline(thin) && isClosedOutline(thick)).toBe(true);
  });
});
