import { sanitizeSmoothing } from './filter';
import { clamp } from './math';
import {
  MAX_WIDTH_PX,
  MIN_WIDTH_PX,
  MODEL_MODE,
  type DynamicsParams,
  type PenModel,
  type StrokeOptions,
} from './types';

export const DEFAULT_MIN_DIST_PX = 1.0;
export const DEFAULT_CANVAS_PX = 1000;
export const DEFAULT_SIMPLIFY_TOLERANCE = 0.8;
export const DEFAULT_PRESSURE_SENSITIVITY = 0.6;

const BASE_DYNAMICS: DynamicsParams = {
  speedRef: 3000,
  initialSpeed: 750,
  minMult: 0.3,
  swingMult: 1.4,
  exponent: 1.5,
  gainMult: 1.8,
  floorRatio: 0.35,
  taperRatio: 0.32,
  taperMaxPx: 55,
  tipMinWidth: 0.6,
  taperSpeedGate: 420,
};

/** 実機の描き心地テストで確定した標準プリセットの初期係数 (SPEC §2.2)。 */
export const BUILTIN_DEFAULTS: Readonly<
  Record<PenModel, Readonly<{ baseWidth: number; smoothing: number; dynamics: Readonly<DynamicsParams> }>>
> = {
  Velvet: { baseWidth: 12, smoothing: 3, dynamics: { ...BASE_DYNAMICS, speedRef: 3000, initialSpeed: 750 } },
  Rococo: { baseWidth: 12, smoothing: 3, dynamics: { ...BASE_DYNAMICS, speedRef: 3000, initialSpeed: 750 } },
  Meteor: {
    baseWidth: 6,
    smoothing: 3,
    dynamics: { ...BASE_DYNAMICS, speedRef: 2500, initialSpeed: 0, exponent: 1.5, gainMult: 1.8, floorRatio: 0.35 },
  },
  Cobalt: { baseWidth: 6, smoothing: 3, dynamics: { ...BASE_DYNAMICS } },
};

/** 詳細設定 UI のスライダー範囲、およびバリデーションのクランプ範囲。 */
export const DYNAMICS_RANGES: Readonly<Record<keyof DynamicsParams, Readonly<{ min: number; max: number }>>> = {
  speedRef: { min: 200, max: 20000 },
  initialSpeed: { min: 0, max: 20000 },
  minMult: { min: 0.02, max: 3 },
  swingMult: { min: 0, max: 4 },
  exponent: { min: 0.3, max: 4 },
  gainMult: { min: 0.1, max: 6 },
  floorRatio: { min: 0, max: 1.5 },
  taperRatio: { min: 0, max: 1 },
  taperMaxPx: { min: 0, max: 300 },
  tipMinWidth: { min: MIN_WIDTH_PX, max: MAX_WIDTH_PX },
  taperSpeedGate: { min: 0, max: 20000 },
};

/** 詳細設定 UI で、モデルごとに出すべき係数。 */
export const MODEL_PARAM_KEYS: Readonly<Record<PenModel, readonly (keyof DynamicsParams)[]>> = {
  Velvet: ['speedRef', 'initialSpeed', 'minMult', 'swingMult'],
  Rococo: [
    'speedRef',
    'initialSpeed',
    'minMult',
    'swingMult',
    'taperRatio',
    'taperMaxPx',
    'tipMinWidth',
    'taperSpeedGate',
  ],
  Meteor: ['speedRef', 'initialSpeed', 'exponent', 'gainMult', 'floorRatio'],
  Cobalt: [],
};

export function isPenModel(v: unknown): v is PenModel {
  return v === 'Velvet' || v === 'Rococo' || v === 'Meteor' || v === 'Cobalt';
}

/** モデルの既定値 + 上書き。非数・範囲外はクランプ/既定値に戻す (NaN を絶対に通さない)。 */
export function resolveDynamics(model: PenModel, partial?: Partial<DynamicsParams> | null): DynamicsParams {
  const defaults = BUILTIN_DEFAULTS[model].dynamics;
  const out = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof DynamicsParams)[]) {
    const v = partial?.[key];
    if (typeof v === 'number' && Number.isFinite(v)) {
      const r = DYNAMICS_RANGES[key];
      out[key] = clamp(v, r.min, r.max);
    }
  }
  return out;
}

export interface StrokeOptionOverrides {
  baseWidth?: number;
  smoothing?: number;
  minDist?: number;
  canvasPx?: number;
  simplifyTolerance?: number;
  pressureSensitivity?: number;
  dynamics?: Partial<DynamicsParams>;
}

export function sanitizeBaseWidth(baseWidth: number, model: PenModel): number {
  return Number.isFinite(baseWidth) && baseWidth > 0
    ? Math.min(baseWidth, MAX_WIDTH_PX)
    : BUILTIN_DEFAULTS[model].baseWidth;
}

/** 任意の StrokeOptions を、計算に安全な値へ正規化する (保存データの読み込み時にも使う)。 */
export function sanitizeStrokeOptions(o: StrokeOptions): StrokeOptions {
  const model: PenModel = isPenModel(o.model) ? o.model : 'Velvet';
  const out: StrokeOptions = {
    mode: MODEL_MODE[model],
    model,
    baseWidth: sanitizeBaseWidth(o.baseWidth, model),
    smoothing: sanitizeSmoothing(o.smoothing),
    minDist: Number.isFinite(o.minDist) && o.minDist >= 0 ? o.minDist : DEFAULT_MIN_DIST_PX,
    canvasPx: Number.isFinite(o.canvasPx) && o.canvasPx > 0 ? o.canvasPx : DEFAULT_CANVAS_PX,
    simplifyTolerance:
      Number.isFinite(o.simplifyTolerance) && o.simplifyTolerance > 0
        ? o.simplifyTolerance
        : DEFAULT_SIMPLIFY_TOLERANCE,
    dynamics: resolveDynamics(model, o.dynamics),
  };
  if (typeof o.pressureSensitivity === 'number' && Number.isFinite(o.pressureSensitivity)) {
    out.pressureSensitivity = clamp(o.pressureSensitivity, 0, 1);
  }
  return out;
}

/** モデルの確定済み初期係数から StrokeOptions を作る。 */
export function makeStrokeOptions(model: PenModel, overrides: StrokeOptionOverrides = {}): StrokeOptions {
  const d = BUILTIN_DEFAULTS[model];
  const raw: StrokeOptions = {
    mode: MODEL_MODE[model],
    model,
    baseWidth: overrides.baseWidth ?? d.baseWidth,
    smoothing: overrides.smoothing ?? d.smoothing,
    minDist: overrides.minDist ?? DEFAULT_MIN_DIST_PX,
    canvasPx: overrides.canvasPx ?? DEFAULT_CANVAS_PX,
    simplifyTolerance: overrides.simplifyTolerance ?? DEFAULT_SIMPLIFY_TOLERANCE,
    dynamics: resolveDynamics(model, overrides.dynamics),
  };
  if (overrides.pressureSensitivity !== undefined) raw.pressureSensitivity = overrides.pressureSensitivity;
  return sanitizeStrokeOptions(raw);
}
