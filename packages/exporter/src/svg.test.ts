import { describe, expect, it } from 'vitest';
import type { PathCommand } from '@rhizochroma/core';
import { canvasToSvg, formatNumber, pathToSvgD, safeColor, strokeOutline } from './svg';
import { activeStrokes } from '@rhizochroma/format';
import { ProjectStore, createProject } from '@rhizochroma/format';
import { horizontalStroke, mapActiveStrokes, projectWith } from './testUtil';

describe('svg', () => {
  it('formatNumber: 丸め・末尾ゼロ除去・-0 の正規化', () => {
    expect(formatNumber(1.23456)).toBe('1.235');
    expect(formatNumber(2)).toBe('2');
    expect(formatNumber(2.5, 1)).toBe('2.5');
    expect(formatNumber(-0.0001)).toBe('0');
    expect(formatNumber(-0)).toBe('0');
    expect(formatNumber(-1.5)).toBe('-1.5');
  });

  it('pathToSvgD: M / L / C / Z を標準の path d にする', () => {
    const cmds: PathCommand[] = [
      { type: 'M', x: 10, y: 20.5 },
      { type: 'L', x: 30, y: 40 },
      { type: 'C', cp1x: 1, cp1y: 2, cp2x: 3, cp2y: 4, x: 5, y: 6 },
      { type: 'Z' },
    ];
    expect(pathToSvgD(cmds)).toBe('M10 20.5L30 40C1 2 3 4 5 6Z');
    expect(pathToSvgD([])).toBe('');
  });

  it('canvasToSvg: EM スクエア viewBox、表示中ストロークだけ path 化、非 BMP ラベルも壊れない', () => {
    const p = projectWith([0x20bb7]);
    const canvas = p.canvases['U+20BB7']!;
    const svg = canvasToSvg(canvas);
    expect(svg).toContain('viewBox="0 0 1000 1000"');
    expect(svg).toContain('aria-label="𠮷"');
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg).toMatch(/d="M[^"]+Z"/);

    const hidden = mapActiveStrokes(canvas, (s) => ({ ...s, visible: false }));
    expect(canvasToSvg(hidden).match(/<path /g)).toBeNull();
    expect(canvasToSvg(hidden, { includeHidden: true }).match(/<path /g)).toHaveLength(1);
  });

  it('色は安全なものだけ通す (属性への注入防止)、単色上書きもできる', () => {
    expect(safeColor('#12ab34')).toBe('#12ab34');
    expect(safeColor('red')).toBe('red');
    expect(safeColor('"><script>alert(1)</script>')).toBe('#000000');
    expect(safeColor('url(javascript:x)')).toBe('#000000');
    const canvas = projectWith([0x41]).canvases['U+0041']!;
    const evil = mapActiveStrokes(canvas, (s) => ({ ...s, color: '"><script>' }));
    expect(canvasToSvg(evil)).not.toContain('<script>');
    expect(canvasToSvg(canvas, { color: '#ff0000' })).toContain('fill="#ff0000"');
  });

  it('cachedOutline が無くても rawPoints から確定輪郭を再構築して出力できる', () => {
    const canvas = projectWith([0x41]).canvases['U+0041']!;
    const stripped = { ...activeStrokes(canvas)[0]!, cachedOutline: undefined };
    const out = strokeOutline(stripped);
    expect(out[0]!.type).toBe('M');
    expect(out[out.length - 1]!.type).toBe('Z');
    expect(out).toEqual(activeStrokes(canvas)[0]!.cachedOutline);
  });

  it('SVG に出るのは採用中の案だけ', () => {
    const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => 1 });
    const key = store.ensureGlyph(0x41);
    store.addStroke(key, horizontalStroke(250));
    store.createVariant(key, { duplicateFrom: store.getCanvas(key)!.activeVariantId });
    store.addStroke(key, horizontalStroke(650)); // 複製した案は 2 画
    expect(canvasToSvg(store.getCanvas(key)!).match(/<path /g)).toHaveLength(2);
    store.setActiveVariant(key, store.getCanvas(key)!.variants[0]!.id);
    expect(canvasToSvg(store.getCanvas(key)!).match(/<path /g)).toHaveLength(1);
  });
});
