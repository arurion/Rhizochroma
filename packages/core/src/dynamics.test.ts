import { describe, expect, it } from 'vitest';
import {
  MIN_DT_SEC,
  applyRococoTaper,
  brushCoefficient,
  computeWidths,
  ewmaBrush,
  ewmaPenFall,
  ewmaPenRise,
  hasUsablePressure,
  movingAverage3,
  pointVelocities,
  rococoScores,
  rococoTaperWidth,
  smoothedKinematics,
} from './dynamics';
import { makeStrokeOptions, resolveDynamics } from './options';
import { lineStroke, randomStroke, rng } from './testUtil';
import { MAX_WIDTH_PX, MIN_WIDTH_PX, PRESET_NAMES, type RawPoint } from './types';

/** px/s で見て分かりやすい直線: n 点、1 点あたり stepPx、dtMs 間隔 → 速度 = stepPx / dtMs × 1000 */
const line = (n: number, stepPx: number, dtMs: number): RawPoint[] => lineStroke(n, stepPx, dtMs);
/** 各点の速さ [px/s] を指定して直線ストロークを作る (10ms 間隔) */
const withSpeeds = (speeds: number[], dtMs = 10): RawPoint[] => {
  let x = 100;
  return speeds.map((v, i) => ({ x: (x += (v * dtMs) / 1000), y: 500, t: i * dtMs }));
};
const rampSpeeds = (from: number, to: number, n: number): number[] => Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));

describe('dynamics', () => {
  it('Lean 定理4: EWMA は [0,1] を保存する', () => {
    const rand = rng(1);
    for (let i = 0; i < 2000; i++) {
      const a = rand();
      const b = rand();
      for (const f of [ewmaBrush, ewmaPenFall, ewmaPenRise]) {
        const r = f(a, b);
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThanOrEqual(1);
      }
    }
  });

  it('Lean 定理3: 異常な baseWidth・係数でも線幅は常に 0 < 0.5 ≤ w ≤ 50', () => {
    const rand = rng(2);
    const weirdBase = [0, -5, NaN, Infinity, 0.001, 12, 5000];
    const weirdDyn = [{}, { speedRef: NaN, gainMult: -3, tipMinWidth: 1e9 }, { minMult: 1e9, swingMult: 1e9 }];
    for (const baseWidth of weirdBase) {
      for (const dynamics of weirdDyn) {
        for (const model of PRESET_NAMES) {
          const o = { ...makeStrokeOptions(model), baseWidth, dynamics: dynamics as never };
          const w = computeWidths(randomStroke(rand, 40), o);
          for (const x of w) {
            expect(Number.isFinite(x)).toBe(true);
            expect(x).toBeGreaterThanOrEqual(MIN_WIDTH_PX);
            expect(x).toBeLessThanOrEqual(MAX_WIDTH_PX);
          }
        }
      }
    }
  });

  it('時刻が同じ/逆行する点では速度 0 (ゼロ除算しない)', () => {
    const v = pointVelocities([
      { x: 0, y: 0, t: 5 },
      { x: 10, y: 0, t: 5 },
      { x: 20, y: 0, t: 3 },
    ]);
    expect(v).toEqual([0, 0, 0]);
  });

  it('速度の単位は 座標単位/秒 (px 座標なら px/s)', () => {
    expect(pointVelocities(line(3, 10, 10))[1]).toBeCloseTo(1000);
  });

  it('Cobalt: 均等幅 (既定 6px)、速度に関わらず一定', () => {
    const o = makeStrokeOptions('Cobalt');
    const a = computeWidths(line(30, 2, 20), o);
    const b = computeWidths(line(30, 60, 5), o);
    expect(new Set([...a, ...b])).toEqual(new Set([6]));
  });

  it('Velvet: 先頭点は初速 750px/s 相当の α0 から始まり、余弦幅式どおり', () => {
    const o = makeStrokeOptions('Velvet');
    const [w0] = computeWidths(line(5, 5, 10), o);
    const alpha0 = brushCoefficient(750, 3000);
    const expected = Math.min(50, 0.5 + 12 * (0.3 + 1.4 * (0.5 * Math.cos(alpha0 * Math.PI) + 0.5)));
    expect(w0).toBeCloseTo(expected, 10);
    expect(alpha0).toBeCloseTo(0.71875, 5);
  });

  it('Velvet: 遅いと太く、速いと細い。入り抜きテーパーは掛けない', () => {
    const o = makeStrokeOptions('Velvet');
    const slow = computeWidths(line(40, 0.5, 40), o);
    const fast = computeWidths(line(40, 40, 8), o);
    expect(slow[39]!).toBeGreaterThan(fast[39]!);
    // 終端が先細りしない: 低速なら終端付近も太いまま
    expect(slow[39]!).toBeGreaterThanOrEqual(slow[20]! - 1e-9);
  });

  it('Meteor: 速いと太く、非常に遅くても floorRatio による最低幅を下回らない', () => {
    const o = makeStrokeOptions('Meteor');
    const slow = computeWidths(line(40, 0.05, 40), o);
    const fast = computeWidths(line(40, 40, 8), o);
    expect(fast[39]!).toBeGreaterThan(slow[39]!);
    const floor = 0.5 + 6 * 0.35;
    for (const w of slow) expect(w).toBeGreaterThanOrEqual(floor - 1e-9);
  });

  it('MA3: 直近最大 3 点の可変ウィンドウ平均', () => {
    expect(movingAverage3([3, 6, 9, 12])).toEqual([3, 4.5, 6, 9]);
    expect(movingAverage3([])).toEqual([]);
  });

  it('キネマティクス: 等速では加速度・躍度がほぼ 0、加速では加速度が正。時刻が同じ点でも発散しない', () => {
    const steady = smoothedKinematics(line(30, 10, 10)); // 1000 px/s
    expect(steady.sv[29]).toBeCloseTo(1000, 3);
    expect(Math.abs(steady.sa[29]!)).toBeLessThan(1e-6);
    expect(Math.abs(steady.sj[29]!)).toBeLessThan(1e-6);
    const accel = smoothedKinematics(withSpeeds(rampSpeeds(100, 2500, 30)));
    expect(accel.sa[25]!).toBeGreaterThan(5000);
    const same = smoothedKinematics([{ x: 0, y: 0, t: 5 }, { x: 10, y: 0, t: 5 }, { x: 20, y: 0, t: 5 }]);
    for (const x of [...same.sv, ...same.sa, ...same.sj]) expect(Number.isFinite(x)).toBe(true);
    expect(MIN_DT_SEC).toBe(0.008);
  });

  const rococo = makeStrokeOptions('Rococo');
  const velvet = makeStrokeOptions('Velvet');

  it('Rococo: 減速して止めたトメは丸く残す (ゲート ≈ 0 = Velvet とほぼ同じ幅)', () => {
    const tome = withSpeeds(rampSpeeds(2500, 50, 30));
    const w = computeWidths(tome, rococo);
    const base = computeWidths(tome, velvet);
    expect(w[w.length - 1]!).toBeGreaterThanOrEqual(base[base.length - 1]! * 0.95); // 先端まで細らず丸く残る
    const k = smoothedKinematics(tome);
    expect(rococoScores(k, 27, rococo.dynamics).aScore).toBeLessThan(0);
    expect(rococoScores(k, 27, rococo.dynamics).gate).toBe(0);
  });

  it('Rococo: 加速して払うと終端が tipMinWidth まで細る', () => {
    const flick = withSpeeds(rampSpeeds(100, 2500, 30));
    const w = computeWidths(flick, rococo);
    const base = computeWidths(flick, velvet);
    expect(rococoScores(smoothedKinematics(flick), 27, rococo.dynamics).gate).toBe(1);
    expect(w[w.length - 1]).toBeCloseTo(0.6, 6);
    expect(w[0]).toBe(base[0]); // 抜きの対象外は不変
    w.forEach((x, i) => expect(x).toBeLessThanOrEqual(base[i]! + 1e-9));
  });

  it('Rococo: 一定の速さで払うと、中間の強さ (0 < gate < 1) で先細りする', () => {
    const steady = withSpeeds(Array.from({ length: 30 }, () => 1500));
    const w = computeWidths(steady, rococo);
    const base = computeWidths(steady, velvet);
    const last = w[w.length - 1]!;
    expect(last).toBeLessThan(base[29]! * 0.75);
    expect(last).toBeGreaterThan(0.6 + 1);
  });

  it('Rococo: 描画中プレビューは、確定よりも弱く (liveRatio 倍) 先行して細る', () => {
    const flick = withSpeeds(rampSpeeds(100, 2500, 30));
    const fin = computeWidths(flick, rococo, { final: true });
    const prev = computeWidths(flick, rococo, { final: false });
    const base = computeWidths(flick, velvet);
    const i = flick.length - 1;
    expect(prev[i]!).toBeLessThan(base[i]!); // 先行して少し細る
    expect(prev[i]!).toBeGreaterThan(fin[i]!); // ただし確定ほどは細らない
    const live0 = computeWidths(flick, makeStrokeOptions('Rococo', { dynamics: { liveRatio: 0 } }), { final: false });
    expect(live0).toEqual(base);
  });

  it('抜きのイージング指数は加速・躍度で 0.45〜1 の範囲で変わる', () => {
    const d = rococo.dynamics;
    const calm = rococoScores(smoothedKinematics(line(30, 10, 10)), 20, d);
    const flick = rococoScores(smoothedKinematics(withSpeeds(rampSpeeds(100, 2500, 30))), 27, d);
    expect(calm.power).toBeCloseTo(0.85, 2);
    expect(flick.power).toBeLessThan(calm.power);
    for (const p of [calm.power, flick.power]) {
      expect(p).toBeGreaterThanOrEqual(0.45);
      expect(p).toBeLessThanOrEqual(1);
    }
  });

  it('抜く長さは min(全長×taperRatio, taperMaxPx)。区間より手前は不変', () => {
    const d = resolveDynamics('Rococo', { taperRatio: 0.5, taperMaxPx: 30, velWeight: 1, accelWeight: 0, jerkWeight: 0, velRef: 50 });
    const pts = line(41, 10, 5); // 全長 400px、2000px/s
    const widths = pts.map(() => 10);
    const out = applyRococoTaper(pts, widths, smoothedKinematics(pts), d);
    expect(out.slice(0, 37)).toEqual(widths.slice(0, 37));
    expect(out[40]).toBeCloseTo(0.6, 6);
  });

  it('Lean 定理16: rococoTaperWidth は [tipMin, maxW] に収まる', () => {
    const rand = rng(7);
    for (let i = 0; i < 2000; i++) {
      const tip = 0.5 + rand() * 5;
      const max = tip + rand() * 50;
      const orig = tip + rand() * (max - tip);
      const target = tip + rand() * (max - tip);
      const r = rococoTaperWidth(orig, target, rand() * 3 - 1);
      expect(r).toBeGreaterThanOrEqual(tip - 1e-9);
      expect(r).toBeLessThanOrEqual(max + 1e-9);
    }
  });

  it('筆圧は「実際に変動している」ときだけ効く (マウス・タッチの固定値は無視)', () => {
    const flat: RawPoint[] = line(20, 5, 10).map((p) => ({ ...p, p: 0.5 }));
    const varying: RawPoint[] = line(20, 5, 10).map((p, i) => ({ ...p, p: i / 19 }));
    expect(hasUsablePressure(flat)).toBe(false);
    expect(hasUsablePressure(varying)).toBe(true);
    const o = makeStrokeOptions('Meteor');
    expect(computeWidths(flat, o)).toEqual(computeWidths(line(20, 5, 10), o));
    const c = computeWidths(varying, o);
    expect(c[19]!).toBeGreaterThan(c[0]!);
  });
});
