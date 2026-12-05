import { describe, expect, it } from 'vitest';
import {
  applyRococoTaper,
  brushCoefficient,
  computeWidths,
  ewmaBrush,
  ewmaPenFall,
  ewmaPenRise,
  hasUsablePressure,
  pointVelocities,
  rococoTaperWidth,
} from './dynamics';
import { makeStrokeOptions, resolveDynamics } from './options';
import { lineStroke, randomStroke, rng } from './testUtil';
import { MAX_WIDTH_PX, MIN_WIDTH_PX, PRESET_NAMES, type RawPoint } from './types';

/** px/s で見て分かりやすい直線: n 点、1 点あたり stepPx、dtMs 間隔 → 速度 = stepPx / dtMs × 1000 */
const line = (n: number, stepPx: number, dtMs: number): RawPoint[] => lineStroke(n, stepPx, dtMs);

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

  it('Rococo: 低速のトメは丸く残す (終端抜きなし = Velvet と同じ幅)', () => {
    const rococo = computeWidths(line(30, 1, 30), makeStrokeOptions('Rococo'));
    const velvet = computeWidths(line(30, 1, 30), makeStrokeOptions('Velvet'));
    expect(rococo).toEqual(velvet);
  });

  it('Rococo: 速く払うと終端が tipMinWidth まで細る (確定時のみ)', () => {
    const o = makeStrokeOptions('Rococo');
    const pts = line(24, 40, 8); // 5000px/s の払い
    const fin = computeWidths(pts, o, { final: true });
    const prev = computeWidths(pts, o, { final: false });
    expect(fin[fin.length - 1]).toBeCloseTo(0.6, 6);
    expect(prev[prev.length - 1]!).toBeGreaterThan(1);
    // 抜きの対象外 (序盤) は両者同じ、抜きで太くなる点はない
    expect(fin[0]).toBe(prev[0]);
    fin.forEach((w, i) => expect(w).toBeLessThanOrEqual(prev[i]! + 1e-9));
  });

  it('Rococo: 抜く長さは min(全長×taperRatio, taperMaxPx)', () => {
    const d = resolveDynamics('Rococo', { taperRatio: 0.5, taperMaxPx: 30, taperSpeedGate: 0 });
    const pts = line(41, 10, 5); // 全長 400px
    const widths = pts.map(() => 10);
    const speeds = pointVelocities(pts);
    const out = applyRococoTaper(pts, widths, speeds, d);
    // 終端から 30px (3 区間) より手前は不変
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
