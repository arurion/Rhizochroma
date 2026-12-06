import { describe, expect, it } from 'vitest';
import {
  BUILTIN_DEFAULTS,
  DYNAMICS_RANGES,
  MODEL_PARAM_KEYS,
  makeStrokeOptions,
  resolveDynamics,
  sanitizeStrokeOptions,
} from './options';
import { PRESET_NAMES } from './types';

describe('options', () => {
  it('実機テストで確定した標準プリセットの初期係数', () => {
    expect(BUILTIN_DEFAULTS.Velvet).toMatchObject({ baseWidth: 12, smoothing: 3 });
    expect(BUILTIN_DEFAULTS.Velvet.dynamics).toMatchObject({
      speedRef: 3000,
      minMult: 0.3,
      swingMult: 1.4,
      initialSpeed: 750,
    });
    expect(BUILTIN_DEFAULTS.Rococo).toMatchObject({ baseWidth: 12, smoothing: 3 });
    expect(BUILTIN_DEFAULTS.Rococo.dynamics).toMatchObject({
      speedRef: 3000,
      minMult: 0.3,
      swingMult: 1.4,
      taperRatio: 0.36,
      taperMaxPx: 65,
      tipMinWidth: 0.6,
      velWeight: 0.6,
      accelWeight: 0.55,
      jerkWeight: 0.25,
      velRef: 650,
      accelRef: 4000,
      jerkRef: 80000,
      liveRatio: 0.35,
    });
    expect(BUILTIN_DEFAULTS.Meteor).toMatchObject({ baseWidth: 6, smoothing: 3 });
    expect(BUILTIN_DEFAULTS.Meteor.dynamics).toMatchObject({
      speedRef: 2500,
      exponent: 1.5,
      gainMult: 1.8,
      floorRatio: 0.35,
    });
    expect(BUILTIN_DEFAULTS.Cobalt).toMatchObject({ baseWidth: 6, smoothing: 3 });
  });

  it('makeStrokeOptions: mode はモデルから決まり、minDist 既定は 1.0px', () => {
    expect(makeStrokeOptions('Velvet')).toMatchObject({ mode: 'brush', minDist: 1.0, canvasPx: 1000 });
    expect(makeStrokeOptions('Meteor').mode).toBe('pen');
    expect(makeStrokeOptions('Cobalt').mode).toBe('uniform');
  });

  it('resolveDynamics: 非数・範囲外はクランプ/既定値に戻る', () => {
    const d = resolveDynamics('Rococo', { speedRef: NaN, taperRatio: 9, tipMinWidth: -1, taperMaxPx: 20 });
    expect(d.speedRef).toBe(3000);
    expect(d.taperRatio).toBe(DYNAMICS_RANGES.taperRatio.max);
    expect(d.tipMinWidth).toBe(DYNAMICS_RANGES.tipMinWidth.min);
    expect(d.taperMaxPx).toBe(20);
  });

  it('sanitizeStrokeOptions: 壊れた値を安全な値へ', () => {
    const bad = {
      ...makeStrokeOptions('Velvet'),
      model: 'Nope' as never,
      baseWidth: -1,
      smoothing: 999,
      minDist: NaN,
      canvasPx: 0,
    };
    const o = sanitizeStrokeOptions(bad);
    expect(o).toMatchObject({ model: 'Velvet', baseWidth: 12, smoothing: 20, minDist: 1, canvasPx: 1000 });
  });

  it('詳細設定 UI 用の MODEL_PARAM_KEYS は全モデルに定義され、Cobalt は空', () => {
    for (const m of PRESET_NAMES) expect(MODEL_PARAM_KEYS[m]).toBeDefined();
    expect(MODEL_PARAM_KEYS.Cobalt).toEqual([]);
    expect(MODEL_PARAM_KEYS.Rococo).toEqual(expect.arrayContaining(['velWeight', 'accelWeight', 'jerkWeight', 'velRef', 'accelRef', 'jerkRef', 'liveRatio']));
    expect(MODEL_PARAM_KEYS.Meteor).toContain('floorRatio');
  });
});
