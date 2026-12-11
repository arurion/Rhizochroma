import { clamp, lerp } from './math';
import { DEFAULT_PRESSURE_SENSITIVITY, resolveDynamics, sanitizeBaseWidth } from './options';
import { MAX_WIDTH_PX, MIN_WIDTH_PX, hasPinnedWidths, type DynamicsParams, type RawPoint, type StrokeOptions } from './types';

/** Lean: ewmaBrush / ewmaPenFall / ewmaPenRise。入力が [0,1] なら出力も [0,1] (定理4)。 */
export const ewmaBrush = (prev: number, curr: number): number => (6 * prev + curr) / 7;
export const ewmaPenFall = (prev: number, curr: number): number => (prev + curr) / 2;
export const ewmaPenRise = (prev: number, curr: number): number => (4 * prev + curr) / 5;

export interface WidthBounds {
  minWidth: number;
  maxWidth: number;
}

/** Lean 定理3: 常に 0 < minWidth ≤ maxWidth。単位は px。 */
export function widthBounds(): WidthBounds {
  return { minWidth: MIN_WIDTH_PX, maxWidth: MAX_WIDTH_PX };
}

export function clampWidth(w: number, b: WidthBounds = widthBounds()): number {
  return clamp(w, b.minWidth, b.maxWidth);
}

/**
 * 各点の移動速度 v = Δs / Δt。座標が px なら単位は px/秒 (t は ms)。
 * Δt ≤ 0 のときは v = 0。先頭点も v = 0。
 */
export function pointVelocities(points: readonly RawPoint[]): number[] {
  const v: number[] = new Array<number>(points.length).fill(0);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const dt = b.t - a.t;
    v[i] = dt > 0 ? (Math.hypot(b.x - a.x, b.y - a.y) / dt) * 1000 : 0;
  }
  return v;
}

/** 各点までの累積弧長。 */
export function cumulativeLengths(points: readonly RawPoint[]): number[] {
  const cum: number[] = points.length > 0 ? [0] : [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    cum.push(cum[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y));
  }
  return cum;
}

/** Velvet / Rococo の係数 c(r) = clamp(2r³ − 5r² + 4r, 0, 1)。 */
export function brushCoefficient(speed: number, speedRef: number): number {
  const r = clamp(speed / speedRef, 0, 1);
  return clamp(2 * r ** 3 - 5 * r ** 2 + 4 * r, 0, 1);
}

/** Meteor の係数 c(r) = r^exponent。 */
export function penCoefficient(speed: number, speedRef: number, exponent: number): number {
  return clamp(speed / speedRef, 0, 1) ** exponent;
}

/**
 * 筆圧が「使える」か。2 点以上で値があり、実際に変動している場合のみ true。
 * マウスやタッチは筆圧が一定 (0.5 や 1) で返ることが多く、それで太さが変わらないようにする。
 */
export function hasUsablePressure(points: readonly RawPoint[]): boolean {
  let min = Infinity;
  let max = -Infinity;
  let count = 0;
  for (const pt of points) {
    if (typeof pt.p === 'number' && Number.isFinite(pt.p)) {
      min = Math.min(min, pt.p);
      max = Math.max(max, pt.p);
      count++;
    }
  }
  return count >= 2 && max - min >= 0.02;
}

/** 直近最大 3 点 (可変ウィンドウ) の移動平均 (MA3)。 */
export function movingAverage3(xs: readonly number[]): number[] {
  return xs.map((_, i) => {
    const from = Math.max(0, i - 2);
    let sum = 0;
    for (let k = from; k <= i; k++) sum += xs[k]!;
    return sum / (i - from + 1);
  });
}

/** 加速度・躍度の微分で割る時間の下限 [秒]。時刻が同じ・極端に近い点でも発散させない。 */
export const MIN_DT_SEC = 0.008;

export interface Kinematics {
  /** 平滑化速度 sv = MA3(v) [px/s] */
  sv: number[];
  /** 平滑化加速度 sa = MA3((sv_i − sv_{i−1}) / max(dt, 0.008)) [px/s²] */
  sa: number[];
  /** 平滑化躍度 sj = MA3((sa_i − sa_{i−1}) / max(dt, 0.008)) [px/s³] */
  sj: number[];
}

/** 点列 (px 座標) の平滑化キネマティクス (SPEC §2.2.3)。 */
export function smoothedKinematics(points: readonly RawPoint[]): Kinematics {
  const sv = movingAverage3(pointVelocities(points));
  const dt = points.map((p, i) => (i === 0 ? MIN_DT_SEC : Math.max((p.t - points[i - 1]!.t) / 1000, MIN_DT_SEC)));
  const sa = movingAverage3(sv.map((x, i) => (i === 0 ? 0 : (x - sv[i - 1]!) / dt[i]!)));
  const sj = movingAverage3(sa.map((x, i) => (i === 0 ? 0 : (x - sa[i - 1]!) / dt[i]!)));
  return { sv, sa, sj };
}

export interface RococoScores {
  vScore: number;
  aScore: number;
  jScore: number;
  /** 抜きゲート 0..1 (0 = 丸く残す、1 = 先端まで細らせる) */
  gate: number;
  /** 抜きのイージング指数 (小さいほど早く細り始める) */
  power: number;
}

/**
 * 終端区間 (start 以降) のキネマティクスから抜きゲートを求める (SPEC §2.2.3)。
 *   vScore = clamp(maxSV / velRef, 0, 1)
 *   aScore = clamp(avgSA / accelRef, −1, 1)   加速ハライ > 0 で強め、減速トメ < 0 で抑える
 *   jScore = clamp(maxPosSJ / jerkRef, 0, 1)  弾き立ち上がりを後押し
 *   gate   = clamp(velWeight·vScore + accelWeight·aScore + jerkWeight·jScore, 0, 1)
 *   power  = clamp(0.85 − 0.25·max(0, aScore) − 0.15·jScore, 0.45, 1)
 */
export function rococoScores(k: Kinematics, start: number, d: DynamicsParams): RococoScores {
  const n = k.sv.length;
  let maxSV = 0;
  let sumSA = 0;
  let maxPosSJ = 0;
  for (let i = start; i < n; i++) {
    maxSV = Math.max(maxSV, k.sv[i]!);
    sumSA += k.sa[i]!;
    maxPosSJ = Math.max(maxPosSJ, k.sj[i]!);
  }
  const count = Math.max(n - start, 1);
  const vScore = clamp(maxSV / d.velRef, 0, 1);
  const aScore = clamp(sumSA / count / d.accelRef, -1, 1);
  const jScore = clamp(maxPosSJ / d.jerkRef, 0, 1);
  return {
    vScore,
    aScore,
    jScore,
    gate: clamp(d.velWeight * vScore + d.accelWeight * aScore + d.jerkWeight * jScore, 0, 1),
    power: clamp(0.85 - 0.25 * Math.max(0, aScore) - 0.15 * jScore, 0.45, 1),
  };
}

/**
 * Lean `rococoTaperWidth`: 元の幅から先端幅へ、強さ strength ∈ [0,1] でブレンドする。
 * Lean の gate (‰, 0..1000) は strength × 1000 に対応する。
 * 定理16: tipMin ≤ orig, target ≤ maxW ならば結果も [tipMin, maxW]。
 */
export function rococoTaperWidth(orig: number, target: number, strength: number): number {
  const s = clamp(strength, 0, 1);
  return orig * (1 - s) + target * s;
}

/**
 * Rococo の終端抜き (SPEC §2.2.3)。速度・加速度・躍度の力学モデルで抜きの強さ (gate) を決める。
 *
 * - 抜く区間: 終端から min(全長 × taperRatio, taperMaxPx)。末尾 3 点は最低でも対象にする。
 * - 区間内の点は、終端に向かう進行度 u (0 → 1) に対し、強さ gate · u^power で tipMinWidth へ近づく。
 *   減速して止めたトメは gate ≈ 0 で丸く残り、加速して払うほど先端まで細る。
 * - gateScale: 確定時は 1、描画中プレビューは liveRatio (その瞬間のゲートを弱めて先行させる)。
 * - 抜きで幅が太くなることはない。
 */
export function applyRococoTaper(
  points: readonly RawPoint[],
  widths: readonly number[],
  kin: Kinematics,
  d: DynamicsParams,
  gateScale = 1,
): number[] {
  const n = points.length;
  const out = widths.slice();
  if (n < 2) return out;
  const cum = cumulativeLengths(points);
  const total = cum[n - 1]!;
  const taperLen = Math.min(d.taperRatio * total, d.taperMaxPx);
  if (!(taperLen > 0)) return out;
  const distToEnd = cum.map((c) => total - c);
  let start = distToEnd.findIndex((x) => x <= taperLen);
  if (start < 0) return out;
  start = Math.min(start, Math.max(n - 3, 0));
  const regionLen = distToEnd[start]!;
  if (!(regionLen > 0)) return out;
  const { gate, power } = rococoScores(kin, start, d);
  const strength = clamp(gate * gateScale, 0, 1);
  if (!(strength > 0)) return out;
  const bounds = widthBounds();
  for (let i = start; i < n; i++) {
    const u = clamp(1 - distToEnd[i]! / regionLen, 0, 1);
    const tapered = rococoTaperWidth(widths[i]!, d.tipMinWidth, strength * u ** power);
    out[i] = clampWidth(Math.min(widths[i]!, tapered), bounds);
  }
  return out;
}

export interface ComputeWidthsOptions {
  /**
   * true (既定): 確定時。Rococo の終端抜きを gate どおりに適用する。
   * false: 描画中のプレビュー。その瞬間のゲートに liveRatio を掛けて、少し細りを先行させる。
   */
  final?: boolean;
}

/**
 * 各点の線幅 [px] を返す。points は **px 座標**であること。戻り値は常に [0.5, 50] 内。
 *
 * - Velvet: 余弦 EWMA。w = min(50, 0.5 + base·(minMult + swingMult·(0.5cos(απ)+0.5)))。
 *           α0 は初速 initialSpeed 相当 (r0 = initialSpeed / speedRef)。入り抜きは掛けない。
 * - Rococo: Velvet と同じ幅 + 確定時の終端抜き。
 * - Meteor: 非対称べき乗 EWMA。w = max(0.5 + (1+base)·gainMult·α, 0.5 + base·floorRatio)。
 * - Cobalt: 一定幅。
 */
export function computeWidths(
  points: readonly RawPoint[],
  options: Pick<StrokeOptions, 'model' | 'baseWidth' | 'dynamics' | 'pressureSensitivity' | 'weightDelta'>,
  opts: ComputeWidthsOptions = {},
): number[] {
  const n = points.length;
  if (n === 0) return [];
  const model = options.model;
  const d = resolveDynamics(model, options.dynamics);
  const base = sanitizeBaseWidth(options.baseWidth, model);
  const bounds = widthBounds();
  const delta = typeof options.weightDelta === 'number' && Number.isFinite(options.weightDelta) ? options.weightDelta : 0;
  // 固定された幅 (部分修正などのあと): 力学モデルも終端抜きも掛けず、そのまま使う。ウェイト変形とクランプは維持する
  if (hasPinnedWidths(points)) return points.map((p) => clampWidth(p.w! + delta, bounds));
  if (model === 'Cobalt') return points.map(() => clampWidth(base + delta, bounds));

  const v = pointVelocities(points);
  const sens = clamp(options.pressureSensitivity ?? DEFAULT_PRESSURE_SENSITIVITY, 0, 1);
  const usePressure = hasUsablePressure(points);

  const widths: number[] = [];
  let alpha =
    model === 'Meteor'
      ? penCoefficient(d.initialSpeed, d.speedRef, d.exponent)
      : brushCoefficient(d.initialSpeed, d.speedRef);

  for (let i = 0; i < n; i++) {
    // 先頭点は速度が未定義なので、初速由来の α0 をそのまま使う。
    if (i > 0) {
      if (model === 'Meteor') {
        const c = penCoefficient(v[i]!, d.speedRef, d.exponent);
        alpha = c < alpha ? ewmaPenFall(alpha, c) : ewmaPenRise(alpha, c);
      } else {
        alpha = ewmaBrush(alpha, brushCoefficient(v[i]!, d.speedRef));
      }
    }
    let w: number;
    if (model === 'Meteor') {
      w = Math.max(
        MIN_WIDTH_PX + (1 + base) * d.gainMult * alpha,
        MIN_WIDTH_PX + base * d.floorRatio,
      );
    } else {
      w = Math.min(
        MAX_WIDTH_PX,
        MIN_WIDTH_PX + base * (d.minMult + d.swingMult * (0.5 * Math.cos(alpha * Math.PI) + 0.5)),
      );
    }
    const pr = points[i]!.p;
    if (usePressure && typeof pr === 'number' && Number.isFinite(pr)) {
      w *= lerp(1, 0.5 + clamp(pr, 0, 1), sens);
    }
    widths.push(clampWidth(w + delta, bounds)); // ウェイト変形。最小幅 > 0 を下回らない
  }

  if (model === 'Rococo') return applyRococoTaper(points, widths, smoothedKinematics(points), d, (opts.final ?? true) ? 1 : d.liveRatio);
  return widths;
}
