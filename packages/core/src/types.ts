/** EM スクエアの論理座標系の一辺 (SPEC §3.2: 0..1000)。 */
export const EM_SIZE = 1000;

/** 線幅の下限・上限 (実ピクセル = 入力時の CSS px)。Lean 定理3/16 の lo, hi に対応。 */
export const MIN_WIDTH_PX = 0.5;
export const MAX_WIDTH_PX = 50;

export interface Point {
  x: number;
  y: number;
}

/**
 * 生入力点。非破壊の源泉データ (SPEC §3.2)。
 * - x, y: EM スクエア論理座標 (0..1000)
 * - t: ミリ秒のタイムスタンプ
 * - p: 筆圧 0..1 (取得できた場合のみ)
 * - w: 固定された線幅 [px] (入力時の CSS px 基準、weightDelta を含まない)。部分修正・平行移動・頂点移動のあとに
 *   元の筆の強弱を保つために持たせる。**全点に有限の w があるときだけ** computeWidths は力学モデルを使わず
 *   w をそのまま採用する (クランプと weightDelta は維持)。一部の点にだけある場合は無視される。
 */
export interface RawPoint extends Point {
  t: number;
  p?: number;
  w?: number;
}

/** 全点に有限の固定幅 w があるか (空は false) */
export function hasPinnedWidths(points: readonly RawPoint[]): boolean {
  return points.length > 0 && points.every((p) => typeof p.w === 'number' && Number.isFinite(p.w));
}

/** Lean: DynamicsMode (brush | pen | uniform) */
export type DynamicsMode = 'brush' | 'pen' | 'uniform';

/** アナグラム詩に由来する 4 標準プリセット (SPEC §2.2)。 */
export type PresetName = 'Velvet' | 'Rococo' | 'Meteor' | 'Cobalt';

/** ダイナミクスの計算モデル。標準プリセット名と同じ 4 種。カスタムプリセットもどれかを土台にする。 */
export type PenModel = PresetName;

export const PRESET_NAMES: readonly PresetName[] = ['Velvet', 'Rococo', 'Meteor', 'Cobalt'];

/** モデル → 保存形式上の mode。Rococo は Velvet と同じ brush 系。 */
export const MODEL_MODE: Readonly<Record<PenModel, DynamicsMode>> = {
  Velvet: 'brush',
  Rococo: 'brush',
  Meteor: 'pen',
  Cobalt: 'uniform',
};

/**
 * ダイナミクスの詳細係数 (SPEC §2.2)。速度の単位はすべて「入力時の CSS px / 秒」。
 * どのモデルでも全項目を保持し、使わない項目は無視される (使う項目は MODEL_PARAM_KEYS)。
 */
export interface DynamicsParams {
  /** 速度の基準 [px/s]。r = clamp(v / speedRef, 0, 1) */
  speedRef: number;
  /** 描き始めの係数 α0 を決める初速 [px/s] (r0 = initialSpeed / speedRef) */
  initialSpeed: number;
  /** Velvet / Rococo: 最小倍率 */
  minMult: number;
  /** Velvet / Rococo: 余弦の振れ幅倍率 */
  swingMult: number;
  /** Meteor: べき指数 (c = r^exponent) */
  exponent: number;
  /** Meteor: 増幅倍率 */
  gainMult: number;
  /** Meteor: 最低幅の比率 (baseWidth × floorRatio) */
  floorRatio: number;
  /** Rococo: 終端抜きの長さ = 全長 × taperRatio (ただし taperMaxPx 以下) */
  taperRatio: number;
  /** Rococo: 終端抜きの最大長 [px] */
  taperMaxPx: number;
  /** Rococo: 先端の幅 [px] */
  tipMinWidth: number;
  /** Rococo 抜きゲート: 速さ・加速度・躍度スコアの重み (gate = clamp(Σ weight·score, 0, 1)) */
  velWeight: number;
  accelWeight: number;
  jerkWeight: number;
  /** Rococo 抜きゲート: スコアの基準。速さ [px/s]・加速度 [px/s²]・躍度 [px/s³] */
  velRef: number;
  accelRef: number;
  jerkRef: number;
  /** Rococo: 描画中プレビューで、その瞬間のゲートに掛けて先行して細らせる割合 (0..1) */
  liveRatio: number;
}

export interface StrokeOptions {
  mode: DynamicsMode;
  model: PenModel;
  /** 太さ [px] (入力時の CSS px 基準) */
  baseWidth: number;
  /** 手ブレ補正の移動平均窓 N (1..20) */
  smoothing: number;
  /** 最小移動距離 [px] */
  minDist: number;
  /**
   * 描いた時点のキャンバス一辺の CSS px。速度・間引き・幅は px 空間で評価し、EM へ変換する
   * (inputScale = canvasPx / EM_SIZE)。既定 1000 (= px と EM が 1:1)。
   */
  canvasPx: number;
  /** Schneider フィッティング許容誤差 [EM 単位] (Step 3 で使用) */
  simplifyTolerance: number;
  dynamics: DynamicsParams;
  /** 筆圧の効き具合 0..1 (省略時 0.6)。筆圧が実際に変動しているストロークにのみ作用する。 */
  pressureSensitivity?: number;
  /**
   * ウェイト変形 Δf [px] (省略時 0)。計算した各点の幅に一律に足す。Bold (> 0) / Light (< 0) の案の生成に使う。
   * 幅は常に [0.5, 50] px にクランプされるので、Light でも w_min > 0 を下回らない。
   */
  weightDelta?: number;
}

/** SPEC §3.2 の cachedOutline と同形。Lean の PathCmd に対応。 */
export type PathCommand =
  | { type: 'M'; x: number; y: number }
  | { type: 'L'; x: number; y: number }
  | { type: 'C'; cp1x: number; cp1y: number; cp2x: number; cp2y: number; x: number; y: number }
  | { type: 'Z' };

/** Lean: isClosedOutline = startsWithMoveTo ∧ endsWithClosePath */
export function isClosedOutline(cmds: readonly PathCommand[]): boolean {
  const first = cmds[0];
  const last = cmds[cmds.length - 1];
  return first !== undefined && first.type === 'M' && last !== undefined && last.type === 'Z';
}
