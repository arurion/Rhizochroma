import { makeStrokeOptions } from '@rhizochroma/core';
import { ProjectStore, createProject, type Canvas, type Project, type Stroke } from '@rhizochroma/format';

/** 水平線ストローク: x 200→600, y = 250 (EM)。Cobalt 太さ 40px, canvasPx 1000 → EM 厚さ 40。 */
export function horizontalStroke(y = 250) {
  return {
    preset: 'Cobalt',
    options: makeStrokeOptions('Cobalt', { baseWidth: 40, smoothing: 1, canvasPx: 1000 }),
    rawPoints: Array.from({ length: 21 }, (_, i) => ({ x: 200 + i * 20, y, t: i * 10 })),
  };
}

export function projectWith(codePoints: readonly number[], metadata: Partial<Project['metadata']> = {}): Project {
  const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z', title: 'Test Font' }), { now: () => 1733300000000 });
  for (const cp of codePoints) store.addStroke(store.ensureGlyph(cp), horizontalStroke());
  return { ...store.project, metadata: { ...store.project.metadata, ...metadata } };
}

// ---- フォントのバイト列を独立にパースする (opentype.js の読み戻しに頼らない検証用) ----

export function findTable(buf: ArrayBuffer, tag: string): number | null {
  const dv = new DataView(buf);
  const n = dv.getUint16(4);
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    const t = String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
    if (t === tag) return dv.getUint32(o + 8);
  }
  return null;
}

export interface CmapSubtable {
  platform: number;
  encoding: number;
  format: number;
  offset: number;
}

export function cmapSubtables(buf: ArrayBuffer): CmapSubtable[] {
  const dv = new DataView(buf);
  const off = findTable(buf, 'cmap');
  if (off === null) return [];
  const n = dv.getUint16(off + 2);
  const out: CmapSubtable[] = [];
  for (let i = 0; i < n; i++) {
    const rec = off + 4 + i * 8;
    const sub = off + dv.getUint32(rec + 4);
    out.push({ platform: dv.getUint16(rec), encoding: dv.getUint16(rec + 2), format: dv.getUint16(sub), offset: sub });
  }
  return out;
}

/** cmap format 12 (32-bit) の全グループを展開して code point → glyph index にする。 */
export function readFormat12(buf: ArrayBuffer): Map<number, number> | null {
  const sub = cmapSubtables(buf).find((s) => s.format === 12);
  if (!sub) return null;
  const dv = new DataView(buf);
  const groups = dv.getUint32(sub.offset + 12);
  const map = new Map<number, number>();
  for (let g = 0; g < groups; g++) {
    const o = sub.offset + 16 + g * 12;
    const start = dv.getUint32(o);
    const end = dv.getUint32(o + 4);
    const gid = dv.getUint32(o + 8);
    for (let cp = start; cp <= end; cp++) map.set(cp, gid + (cp - start));
  }
  return map;
}

/** 採用中の案のストロークだけを加工したキャンバスを返す (テスト用)。 */
export function mapActiveStrokes(canvas: Canvas, fn: (s: Stroke) => Stroke): Canvas {
  return { ...canvas, variants: canvas.variants.map((v) => (v.id === canvas.activeVariantId ? { ...v, strokes: v.strokes.map(fn) } : v)) };
}
