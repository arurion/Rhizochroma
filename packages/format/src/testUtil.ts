import { makeStrokeOptions, type PenModel, type RawPoint, type StrokeOptions } from '@rhizochroma/core';
import type { StrokeInput } from './store';

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function walk(rand: () => number, n: number): RawPoint[] {
  const pts: RawPoint[] = [];
  let x = 200 + rand() * 600;
  let y = 200 + rand() * 600;
  let t = 0;
  for (let i = 0; i < n; i++) {
    x += (rand() - 0.5) * 80;
    y += (rand() - 0.5) * 80;
    t += 6 + rand() * 14;
    pts.push({ x, y, t, p: 0.5 });
  }
  return pts;
}

export function strokeInput(rand: () => number, model: PenModel = 'Velvet', n = 12): StrokeInput {
  return { preset: model, options: makeStrokeOptions(model, { canvasPx: 360 }), rawPoints: walk(rand, n) };
}

export function optionsFor(model: PenModel, baseWidth: number): StrokeOptions {
  return makeStrokeOptions(model, { baseWidth, canvasPx: 360 });
}
