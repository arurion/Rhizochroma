import type { PathCommand, Point } from '@rhizochroma/core';

export type GuideShape =
  | { id: string; shape: 'rect'; x: number; y: number; w: number; h: number }
  | { id: string; shape: 'line'; x1: number; y1: number; x2: number; y2: number };

export interface GuideFlags {
  em: boolean;
  face: boolean;
  baseline: boolean;
  center: boolean;
}

/** 字面 (見た目の文字枠) の内側余白。EM に対して 4%。 */
export const FACE_INSET = 40;

/**
 * EM スクエア (0..1000, y 下向き) 上のガイド。ベースラインは SPEC §4-3 の座標変換から
 * y_font = ascender − y·upm/1000 = 0 となる y = ascender·1000/upm。
 */
export function guideShapes(
  flags: GuideFlags,
  metrics: { ascender: number; unitsPerEm: number },
): GuideShape[] {
  const out: GuideShape[] = [];
  if (flags.em) out.push({ id: 'em', shape: 'rect', x: 0, y: 0, w: 1000, h: 1000 });
  if (flags.face) {
    out.push({ id: 'face', shape: 'rect', x: FACE_INSET, y: FACE_INSET, w: 1000 - 2 * FACE_INSET, h: 1000 - 2 * FACE_INSET });
  }
  if (flags.baseline) {
    const y = (metrics.ascender * 1000) / (metrics.unitsPerEm > 0 ? metrics.unitsPerEm : 1000);
    out.push({ id: 'baseline', shape: 'line', x1: 0, y1: y, x2: 1000, y2: y });
  }
  if (flags.center) {
    out.push({ id: 'center-x', shape: 'line', x1: 500, y1: 0, x2: 500, y2: 1000 });
    out.push({ id: 'center-y', shape: 'line', x1: 0, y1: 500, x2: 1000, y2: 500 });
  }
  return out;
}

export interface XRayGeometry {
  /** アンカー (オンカーブ点) */
  anchors: Point[];
  /** ハンドル (制御点) と、それが属するアンカーへの線 */
  handles: { anchor: Point; control: Point }[];
}

/** X-Ray (輪郭＆制御点透視) 用: 輪郭コマンドからアンカーとハンドルを取り出す。 */
export function xrayGeometry(cmds: readonly PathCommand[]): XRayGeometry {
  const anchors: Point[] = [];
  const handles: XRayGeometry['handles'] = [];
  let prev: Point | null = null;
  for (const c of cmds) {
    if (c.type === 'M' || c.type === 'L') {
      prev = { x: c.x, y: c.y };
      anchors.push(prev);
    } else if (c.type === 'C') {
      const end = { x: c.x, y: c.y };
      if (prev) handles.push({ anchor: prev, control: { x: c.cp1x, y: c.cp1y } });
      handles.push({ anchor: end, control: { x: c.cp2x, y: c.cp2y } });
      anchors.push(end);
      prev = end;
    }
  }
  return { anchors, handles };
}
