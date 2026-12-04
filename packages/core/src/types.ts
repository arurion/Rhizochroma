/** EM スクエアの論理座標系の一辺 (SPEC §3.2: 0..1000)。 */
export const EM_SIZE = 1000;

export interface Point {
  x: number;
  y: number;
}

/**
 * 生入力点。非破壊の源泉データ (SPEC §3.2)。
 * - x, y: EM スクエア論理座標 (0..1000)
 * - t: ミリ秒のタイムスタンプ
 * - p: 筆圧 0..1 (取得できた場合のみ)
 */
export interface RawPoint extends Point {
  t: number;
  p?: number;
}

/** Lean: DynamicsMode (brush | pen | uniform) */
export type DynamicsMode = 'brush' | 'pen' | 'uniform';

/** アナグラム詩に由来する 4 プリセット (SPEC §2.2)。 */
export type PresetName = 'Velvet' | 'Meteor' | 'Rococo' | 'Cobalt';

export const PRESET_NAMES: readonly PresetName[] = ['Velvet', 'Meteor', 'Rococo', 'Cobalt'];

/**
 * プリセット → 保存形式上の mode。
 * Lean の DynamicsMode は 3 値しかないため、Rococo は brush 系 (入り抜きあり) として扱う。
 */
export const PRESET_MODE: Readonly<Record<PresetName, DynamicsMode>> = {
  Velvet: 'brush',
  Rococo: 'brush',
  Meteor: 'pen',
  Cobalt: 'uniform',
};

export interface StrokeOptions {
  mode: DynamicsMode;
  baseWidth: number;
  /** 手ブレ補正の移動平均窓 N (1..20) */
  smoothing: number;
  /** 最小移動距離 (EM 論理単位) */
  minDist: number;
  /** 始点テーパー長 (ストローク全長に対する割合 0..1) */
  startTaper: number;
  /** 終点テーパー長 (ストローク全長に対する割合 0..1) */
  endTaper: number;
  /** Schneider フィッティング許容誤差 (Step 3 で使用) */
  simplifyTolerance: number;
  /**
   * 筆圧の効き具合 0..1 (省略時 0.6)。筆圧が実際に変動しているストロークにのみ作用する。
   * 保存形式への後方互換な任意拡張。
   */
  pressureSensitivity?: number;
}

export const DEFAULT_STROKE_OPTIONS: Readonly<StrokeOptions> = {
  mode: 'brush',
  baseWidth: 36,
  smoothing: 4,
  minDist: 1.0,
  startTaper: 0.15,
  endTaper: 0.4,
  simplifyTolerance: 0.8,
};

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
