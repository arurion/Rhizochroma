import { describe, expect, it } from 'vitest';
import { activeStrokes } from '@rhizochroma/format';
import { LayeredCanvas, MAX_BUFFER_SIDE, type CanvasLike, type Ctx2DLike } from './canvas2d';
import { projectWith } from './testUtil';

type Entry = (string | number)[];
function recCtx(log: Entry[]): Ctx2DLike {
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    lineJoin: '',
    moveTo: (x, y) => void log.push(['M', x, y]),
    lineTo: (x, y) => void log.push(['L', x, y]),
    bezierCurveTo: (a, b, c, d, x, y) => void log.push(['C', a, b, c, d, x, y]),
    closePath: () => void log.push(['Z']),
    clearRect: () => void log.push(['clear']),
    setTransform: (a, b, c, d, e, f) => void log.push(['T', a, b, c, d, e, f]),
    beginPath: () => void log.push(['begin']),
    fill: () => void log.push(['fill']),
    stroke: () => void log.push(['stroke']),
  };
}
const canvas = (log: Entry[]): CanvasLike => {
  const ctx = recCtx(log);
  return { width: 0, height: 0, getContext: () => ctx };
};
const OUTLINE = [{ type: 'M' as const, x: 100, y: 200 }, { type: 'L' as const, x: 300, y: 400 }, { type: 'Z' as const }];

describe('LayeredCanvas: 紙の範囲 (frame) — 大きなグリフ', () => {
  it('既定 (EM スクエア): 従来どおり正方形のバッファ・単位行列だけ (平行移動なし)', () => {
    const log: Entry[] = [];
    const p = canvas(log);
    const lc = new LayeredCanvas(p, canvas([]));
    expect(lc.resize(360, 2)).toBe(720);
    expect([p.width, p.height, lc.scale]).toEqual([720, 720, 0.72]);
    lc.renderPreview(OUTLINE);
    expect(log.filter((e) => e[0] === 'T')).toEqual([['T', 1, 0, 0, 1, 0, 0]]);
    expect(log.filter((e) => e[0] === 'M')).toEqual([['M', 100 * 0.72, 200 * 0.72]]);
  });

  it('横に伸びた frame: バッファの縦横比が frame の縦横比になり、縦の基準 (1000 EM) の倍率は変わらない', () => {
    const p = canvas([]);
    const c = canvas([]);
    const lc = new LayeredCanvas(p, c);
    const side = lc.resize(100, 1, undefined, { x: -250, y: -250, w: 3500, h: 1500 });
    expect(side).toBe(100); // EM 1000 あたりのバッファの長さ = 従来と同じ
    expect(lc.scale).toBeCloseTo(0.1, 12);
    expect([p.width, p.height, c.width, c.height]).toEqual([350, 150, 350, 150]);
  });

  it('frame の左上 (EM) がバッファの左上になるよう平行移動する。座標は倍率だけをかける (枠の外 y<0, y>1000 も描ける)', () => {
    const log: Entry[] = [];
    const lc = new LayeredCanvas(canvas([]), canvas(log));
    lc.resize(100, 1, undefined, { x: -250, y: -250, w: 3500, h: 1500 });
    lc.renderCommitted([], null);
    expect(log.filter((e) => e[0] === 'T').at(-1)).toEqual(['T', 1, 0, 0, 1, 25, 25]); // -(-250) × 0.1
    log.length = 0;
    const project = projectWith([0x3042]);
    const strokes = activeStrokes(project.canvases['U+3042']!);
    lc.renderCommitted(strokes, null);
    expect(log.filter((e) => e[0] === 'T')).toEqual([['T', 1, 0, 0, 1, 0, 0], ['T', 1, 0, 0, 1, 25, 25]]); // 消去は単位行列、描画は平行移動つき
    expect(log.some((e) => e[0] === 'fill')).toBe(true);
  });

  it('frame を既定に戻すと、平行移動も外れる', () => {
    const log: Entry[] = [];
    const lc = new LayeredCanvas(canvas(log), canvas([]));
    lc.resize(100, 1, undefined, { x: -250, y: -250, w: 3500, h: 1500 });
    lc.resize(100, 1);
    lc.renderPreview(OUTLINE);
    expect(log.filter((e) => e[0] === 'T')).toEqual([['T', 1, 0, 0, 1, 0, 0]]);
  });

  it('バッファが大きくなりすぎるときは、倍率を落として面積・一辺の上限に収める (縦横比は保つ)', () => {
    const p = canvas([]);
    const lc = new LayeredCanvas(p, canvas([]));
    lc.resize(1000, 3, { maxArea: 1_000_000 }, { x: 0, y: 0, w: 8000, h: 1000 });
    expect(p.width * p.height).toBeLessThanOrEqual(1_000_000);
    expect(p.width / p.height).toBeCloseTo(8, 1);
    expect(lc.scale).toBeLessThan(1);
    const q = canvas([]);
    const lc2 = new LayeredCanvas(q, canvas([]));
    lc2.resize(1000, 1, { maxArea: 1e12 }, { x: 0, y: 0, w: 20000, h: 1500 }); // 面積は十分でも一辺の上限
    expect(q.width).toBeLessThanOrEqual(MAX_BUFFER_SIDE);
    expect(q.height).toBeGreaterThanOrEqual(1);
  });
});
