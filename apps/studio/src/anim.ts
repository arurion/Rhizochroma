import type { RawPoint } from '@rhizochroma/core';
import type { Stroke } from '@rhizochroma/format';

export interface AnimSegment {
  strokeId: number;
  start: number;
  duration: number;
}
export interface AnimPlan {
  segments: AnimSegment[];
  total: number;
}
export interface AnimFrame {
  /** 描き終わったストロークの ID (書き順) */
  doneIds: number[];
  /** 描いている途中のストローク (fraction: 0..1) */
  partial: { strokeId: number; fraction: number } | null;
  finished: boolean;
}

const MIN_DURATION = 180;
const MAX_DURATION = 1500;
const GAP = 140;

/** 書き順アニメーションの時間割。表示中のストロークを書き順に、実際に書いた速さを speed 倍で再生する。 */
export function planAnimation(strokes: readonly Stroke[], speed = 1): AnimPlan {
  const s = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const segments: AnimSegment[] = [];
  let cursor = 0;
  for (const stroke of strokes) {
    if (!stroke.visible || stroke.rawPoints.length === 0) continue;
    const t0 = stroke.rawPoints[0]!.t;
    const t1 = stroke.rawPoints[stroke.rawPoints.length - 1]!.t;
    const duration = Math.min(Math.max((t1 - t0) / s, MIN_DURATION / s), MAX_DURATION / s);
    segments.push({ strokeId: stroke.id, start: cursor, duration });
    cursor += duration + GAP / s;
  }
  const total = segments.length === 0 ? 0 : cursor - GAP / s;
  return { segments, total };
}

export function frameAt(plan: AnimPlan, elapsed: number): AnimFrame {
  const doneIds: number[] = [];
  let partial: AnimFrame['partial'] = null;
  for (const seg of plan.segments) {
    if (elapsed >= seg.start + seg.duration) doneIds.push(seg.strokeId);
    else if (elapsed >= seg.start) {
      partial = { strokeId: seg.strokeId, fraction: Math.min(Math.max((elapsed - seg.start) / seg.duration, 0), 1) };
      break;
    } else break;
  }
  return { doneIds, partial, finished: elapsed >= plan.total };
}

/** 生入力のうち、全体の時間のうち fraction まで進んだ時点までの点列 (最低 1 点)。 */
export function prefixByFraction(raw: readonly RawPoint[], fraction: number): RawPoint[] {
  if (raw.length === 0) return [];
  if (fraction >= 1) return raw.slice();
  const t0 = raw[0]!.t;
  const span = raw[raw.length - 1]!.t - t0;
  if (!(span > 0) || !(fraction > 0)) return [raw[0]!];
  const limit = t0 + span * fraction;
  const out = raw.filter((p) => p.t <= limit);
  return out.length > 0 ? out : [raw[0]!];
}
