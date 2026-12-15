import { makeStrokeOptions } from '@rhizochroma/core';
import { ProjectStore, activeStrokes, createProject, type Stroke } from '@rhizochroma/format';
import { describe, expect, it } from 'vitest';
import { BLEED_EM, EM_FRAME, MAX_FRAME_EM, contentFrame, paperFrame, strokesBounds } from './frame';
import { canvasToSvg } from './svg';

/** x0..x1 の水平線 (Cobalt・太さ 40 EM) を 1 本描いた文字のストローク群 */
function line(x0: number, x1: number, y: number, advance = 1000): { strokes: Stroke[]; canvas: ReturnType<ProjectStore['getCanvas']> } {
  const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => 1 });
  const key = store.ensureGlyph(0x3042);
  store.setAdvanceWidth(key, advance);
  const n = 12;
  store.addStroke(key, { preset: 'Cobalt', options: makeStrokeOptions('Cobalt', { baseWidth: 40, smoothing: 1, canvasPx: 1000 }), rawPoints: Array.from({ length: n }, (_, i) => ({ x: x0 + ((x1 - x0) * i) / (n - 1), y, t: i * 10 })) });
  const canvas = store.getCanvas(key)!;
  return { strokes: activeStrokes(canvas), canvas };
}

describe('strokesBounds', () => {
  it('輪郭の外接矩形 (線の太さを含む)。見えないストロークと、線が無いときは除く / null', () => {
    const { strokes } = line(200, 800, 500);
    const b = strokesBounds(strokes)!;
    expect(b.minX).toBeLessThan(200); // 丸い端と太さの分だけ外側
    expect(b.maxX).toBeGreaterThan(800);
    expect(b.minY).toBeLessThan(500);
    expect(b.maxY).toBeGreaterThan(500);
    expect(strokesBounds([])).toBeNull();
    expect(strokesBounds(strokes.map((s) => ({ ...s, visible: false })))).toBeNull();
  });
});

describe('paperFrame: 作業キャンバス (紙) の範囲', () => {
  it('通常の文字 (送り幅 1000 以下・枠の内側に描いた・余白の設定なし) は EM スクエアのまま', () => {
    expect(paperFrame(1000, line(200, 800, 500).strokes, false)).toEqual(EM_FRAME);
    expect(paperFrame(600, [], false)).toEqual(EM_FRAME);
    expect(paperFrame(Number.NaN, [], false)).toEqual(EM_FRAME);
  });

  it('余白の設定 (bleed) が有効なら、上下左右に余白を足す', () => {
    expect(paperFrame(1000, [], true)).toEqual({ x: -BLEED_EM, y: -BLEED_EM, w: 1000 + 2 * BLEED_EM, h: 1000 + 2 * BLEED_EM });
  });

  it('送り幅が 1000 を超えると、横は送り幅まで伸び、上下左右に余白が付く (﷽ や大きな合字)', () => {
    expect(paperFrame(3000, [], false)).toEqual({ x: -BLEED_EM, y: -BLEED_EM, w: 3000 + 2 * BLEED_EM, h: 1000 + 2 * BLEED_EM });
    expect(paperFrame(8000, [], false)).toMatchObject({ x: -BLEED_EM, w: 8000 + 2 * BLEED_EM });
  });

  it('すでに描かれた線が枠の外にはみ出していれば、見えなくならないよう広げる (送り幅・設定にかかわらず)', () => {
    const f = paperFrame(1000, line(-100, 400, 1100).strokes, false); // 左と下へはみ出している
    expect(f.x).toBeLessThanOrEqual(-100 - 20);
    expect(f.y).toBeLessThanOrEqual(-BLEED_EM);
    expect(f.y + f.h).toBeGreaterThan(1100 + 20);
    const b = strokesBounds(line(-100, 400, 1100).strokes)!;
    for (const [lo, hi, from, size] of [[b.minX, b.maxX, f.x, f.w], [b.minY, b.maxY, f.y, f.h]] as const) {
      expect(from).toBeLessThanOrEqual(lo);
      expect(from + size).toBeGreaterThanOrEqual(hi);
    }
  });

  it('線が余白の外まで大きくはみ出していれば、それも含める。紙の一辺には上限がある', () => {
    const wide = paperFrame(1000, line(-3000, 5000, 500).strokes, false);
    expect(wide.x).toBeLessThanOrEqual(-3000);
    expect(wide.x + wide.w).toBeGreaterThanOrEqual(5000);
    expect(paperFrame(1_000_000, [], false).w).toBeLessThanOrEqual(MAX_FRAME_EM);
  });

  it('縦の基準は 1000 EM のまま (線の太さが他の文字と同じ。h は 1000 + 余白)', () => {
    expect(paperFrame(5000, [], false).h).toBe(1000 + 2 * BLEED_EM);
    expect(paperFrame(5000, [], false).y).toBe(-BLEED_EM);
  });
});

describe('contentFrame / canvasToSvg: SVG 書き出しの範囲 (余白なし)', () => {
  it('通常の文字は従来と同じ viewBox="0 0 1000 1000"、width/height = size', () => {
    const { canvas } = line(200, 800, 500);
    const svg = canvasToSvg(canvas!, { size: 400 });
    expect(svg).toContain('viewBox="0 0 1000 1000" width="400" height="400"');
    expect(contentFrame(1000, activeStrokes(canvas!))).toEqual(EM_FRAME);
  });

  it('送り幅が大きい文字は、横を送り幅まで広げる。大きさは EM あたりの px を保つ', () => {
    const { canvas } = line(200, 2800, 500, 3000);
    const svg = canvasToSvg(canvas!, { size: 400 });
    expect(svg).toContain('viewBox="0 0 3000 1000" width="1200" height="400"');
  });

  it('枠の外にはみ出した線も、切れないよう viewBox に入る', () => {
    const { canvas } = line(-200, 600, 1200);
    const svg = canvasToSvg(canvas!);
    const m = /viewBox="(-?\d+) (-?\d+) (\d+) (\d+)"/.exec(svg)!;
    const [x, y, w, h] = m.slice(1).map(Number) as [number, number, number, number];
    expect(x).toBeLessThanOrEqual(-200);
    expect(y).toBe(0);
    expect(y + h).toBeGreaterThan(1200);
    expect(x + w).toBeGreaterThanOrEqual(1000);
  });
});
