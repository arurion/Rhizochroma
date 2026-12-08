import { describe, expect, it } from 'vitest';
import { LayeredCanvas, computeBufferSize, tracePath, type CanvasLike, type Ctx2DLike } from './canvas2d';
import { activeStrokes } from '@rhizochroma/format';
import { projectWith } from './testUtil';

function fakeCtx(log: string[]): Ctx2DLike {
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    lineJoin: '',
    moveTo: (x, y) => void log.push(`M ${x} ${y}`),
    lineTo: (x, y) => void log.push(`L ${x} ${y}`),
    bezierCurveTo: (a, b, c, d, x, y) => void log.push(`C ${a} ${b} ${c} ${d} ${x} ${y}`),
    closePath: () => void log.push('Z'),
    clearRect: () => void log.push('clear'),
    setTransform: () => void log.push('transform'),
    beginPath: () => void log.push('begin'),
    fill: () => void log.push('fill'),
    stroke: () => void log.push('stroke'),
  };
}
function fakeCanvas(log: string[]): CanvasLike {
  const ctx = fakeCtx(log);
  return { width: 0, height: 0, getContext: () => ctx };
}

describe('canvas2d', () => {
  it('tracePath: EM → 描画座標へ倍率をかけて sink へ流す', () => {
    const log: string[] = [];
    tracePath(fakeCtx(log), [
      { type: 'M', x: 100, y: 200 },
      { type: 'L', x: 300, y: 400 },
      { type: 'C', cp1x: 1, cp1y: 2, cp2x: 3, cp2y: 4, x: 5, y: 6 },
      { type: 'Z' },
    ], 0.5);
    expect(log).toEqual(['M 50 100', 'L 150 200', 'C 0.5 1 1.5 2 2.5 3', 'Z']);
  });

  it('computeBufferSize: DPR 上限・最大面積でクランプし、不正値でも 1 以上の整数', () => {
    expect(computeBufferSize(360, 2)).toBe(720);
    expect(computeBufferSize(360, 9)).toBe(1080); // maxDpr 3
    expect(computeBufferSize(4000, 3)).toBe(2896); // maxArea 8,388,608 → 2896²
    expect(computeBufferSize(1000, 3, { maxArea: 1_000_000 })).toBe(1000);
    for (const bad of [0, -5, NaN, Infinity]) {
      const v = computeBufferSize(bad, bad);
      expect(Number.isInteger(v) && v >= 1).toBe(true);
    }
  });

  it('LayeredCanvas.resize: 2 層とも同じ正方バッファにする', () => {
    const preview = fakeCanvas([]);
    const committed = fakeCanvas([]);
    const lc = new LayeredCanvas(preview, committed);
    expect(lc.resize(360, 2)).toBe(720);
    expect([preview.width, preview.height, committed.width, committed.height]).toEqual([720, 720, 720, 720]);
  });

  it('描画中の更新は preview 層だけを触り、確定層は触らない', () => {
    const pLog: string[] = [];
    const cLog: string[] = [];
    const lc = new LayeredCanvas(fakeCanvas(pLog), fakeCanvas(cLog));
    lc.resize(1000, 1);
    lc.renderPreview([{ type: 'M', x: 10, y: 10 }, { type: 'L', x: 20, y: 20 }, { type: 'Z' }]);
    expect(pLog).toContain('fill');
    expect(cLog).toEqual([]);
    pLog.length = 0;
    lc.renderPreview(null); // 消去のみ
    expect(pLog).toEqual(['transform', 'clear']);
  });

  it('確定層: 表示中のストロークだけを書き順に塗り、ホバー中の 1 画だけ輪郭を強調する', () => {
    const cLog: string[] = [];
    const lc = new LayeredCanvas(fakeCanvas([]), fakeCanvas(cLog));
    lc.resize(1000, 1);
    const canvas = projectWith([0x41]).canvases['U+0041']!;
    const s = activeStrokes(canvas)[0]!;
    const strokes = [s, { ...s, id: 2 }, { ...s, id: 3, visible: false }];
    lc.renderCommitted(strokes);
    expect(cLog.filter((x) => x === 'fill')).toHaveLength(2);
    expect(cLog).not.toContain('stroke');
    cLog.length = 0;
    lc.renderCommitted(strokes, 2);
    expect(cLog.filter((x) => x === 'fill')).toHaveLength(2);
    expect(cLog.filter((x) => x === 'stroke')).toHaveLength(1);
    cLog.length = 0;
    lc.renderCommitted(strokes, 3); // 非表示のストロークは強調しない
    expect(cLog).not.toContain('stroke');
  });

  it('コンテキストが取得できない場合も例外を出さない', () => {
    const lc = new LayeredCanvas({ width: 0, height: 0, getContext: () => null }, { width: 0, height: 0, getContext: () => null });
    expect(() => {
      lc.renderPreview(null);
      lc.renderCommitted([]);
      lc.clearAll();
    }).not.toThrow();
  });
});
