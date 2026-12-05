import { describe, expect, it } from 'vitest';
import {
  computeWidths,
  ewmaBrush,
  ewmaPenFall,
  ewmaPenRise,
  hasUsablePressure,
  pointVelocities,
  taperEnvelope,
  widthBounds,
} from './dynamics';
import { lineStroke, randomStroke, rng } from './testUtil';
import { DEFAULT_STROKE_OPTIONS, PRESET_NAMES, type RawPoint } from './types';

const opts = DEFAULT_STROKE_OPTIONS;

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
    expect(ewmaBrush(0, 1)).toBeCloseTo(1 / 7);
    expect(ewmaPenRise(0, 1)).toBeCloseTo(1 / 5);
    expect(ewmaPenFall(1, 0)).toBeCloseTo(0.5);
  });

  it('Lean 定理3: どんな入力でも線幅は常に 0 < min ≤ w ≤ max', () => {
    const rand = rng(2);
    const weird = [0, -5, NaN, Infinity, 0.001, 36, 5000];
    for (const base of weird) {
      const b = widthBounds(base);
      expect(b.minWidth).toBeGreaterThan(0);
      expect(b.maxWidth).toBeGreaterThanOrEqual(b.minWidth);
      for (const preset of PRESET_NAMES) {
        const w = computeWidths(randomStroke(rand, 40), preset, { ...opts, baseWidth: base });
        for (const x of w) {
          expect(Number.isFinite(x)).toBe(true);
          expect(x).toBeGreaterThanOrEqual(b.minWidth);
          expect(x).toBeLessThanOrEqual(b.maxWidth);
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

  it('速度の単位は EM 単位/秒', () => {
    expect(pointVelocities(lineStroke(3, 10, 10))[1]).toBeCloseTo(1000);
  });

  it('Cobalt は速度に関わらず一定幅', () => {
    const slow = computeWidths(lineStroke(30, 2, 20), 'Cobalt', opts);
    const fast = computeWidths(lineStroke(30, 60, 5), 'Cobalt', opts);
    expect(new Set([...slow, ...fast]).size).toBe(1);
    expect(slow[0]).toBe(36);
  });

  it('Velvet: 遅いと太く、速いと細い', () => {
    const noTaper = { ...opts, startTaper: 0, endTaper: 0 };
    const slow = computeWidths(lineStroke(40, 1, 40), 'Velvet', noTaper);
    const fast = computeWidths(lineStroke(40, 60, 5), 'Velvet', noTaper);
    expect(slow[slow.length - 1]!).toBeGreaterThan(fast[fast.length - 1]!);
  });

  it('Meteor: 速いと太い', () => {
    const slow = computeWidths(lineStroke(40, 1, 40), 'Meteor', opts);
    const fast = computeWidths(lineStroke(40, 60, 5), 'Meteor', opts);
    expect(fast[fast.length - 1]!).toBeGreaterThan(slow[slow.length - 1]!);
  });

  it('Rococo: 始点・終点が中央より細い', () => {
    const w = computeWidths(lineStroke(60, 8, 12), 'Rococo', { ...opts, startTaper: 0.2, endTaper: 0.3 });
    const mid = w[Math.floor(w.length / 2)]!;
    expect(w[0]!).toBeLessThan(mid);
    expect(w[w.length - 1]!).toBeLessThan(mid);
  });

  it('taperEnvelope: 端で floor、内側で 1', () => {
    expect(taperEnvelope(0, 0.2, 0.2, 0.3)).toBeCloseTo(0.3);
    expect(taperEnvelope(1, 0.2, 0.2, 0.3)).toBeCloseTo(0.3);
    expect(taperEnvelope(0.5, 0.2, 0.2, 0.3)).toBe(1);
  });

  it('筆圧は「実際に変動している」ときだけ効く (マウス・タッチの固定値は無視)', () => {
    const flat: RawPoint[] = lineStroke(20, 5, 10).map((p) => ({ ...p, p: 0.5 }));
    const varying: RawPoint[] = lineStroke(20, 5, 10).map((p, i) => ({ ...p, p: i / 19 }));
    expect(hasUsablePressure(flat)).toBe(false);
    expect(hasUsablePressure(varying)).toBe(true);
    const noTaper = { ...opts, startTaper: 0, endTaper: 0 };
    const a = computeWidths(flat, 'Meteor', noTaper);
    const b = computeWidths(lineStroke(20, 5, 10), 'Meteor', noTaper);
    expect(a).toEqual(b);
    const c = computeWidths(varying, 'Meteor', noTaper);
    expect(c[19]!).toBeGreaterThan(c[0]!);
  });
});
