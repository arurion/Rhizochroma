import type { RawPoint } from './types';

/** 決定的な擬似乱数 (mulberry32)。テストの再現性のため。 */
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

export function randomStroke(rand: () => number, n: number): RawPoint[] {
  const pts: RawPoint[] = [];
  let x = 100 + rand() * 800;
  let y = 100 + rand() * 800;
  let t = 0;
  for (let i = 0; i < n; i++) {
    x += (rand() - 0.5) * 120;
    y += (rand() - 0.5) * 120;
    t += 4 + rand() * 20;
    pts.push({ x, y, t, p: rand() });
  }
  return pts;
}

/** 等速の直線ストローク。 */
export function lineStroke(n: number, dx: number, dtMs: number, y = 500): RawPoint[] {
  return Array.from({ length: n }, (_, i) => ({ x: 100 + i * dx, y, t: i * dtMs }));
}
