import type { KeyValueStorage } from '@rhizochroma/format';

export interface Prefs {
  /** ガラス効果 (透け・ぼかし)。false で不透明の等価色に縮退する (SPEC §5.1-3) */
  glass: boolean;
  /** スタイラス優先 (Palm Rejection): ペンのみ描画し、指はパン・ズーム・2 本指タップ Undo (SPEC §5.2) */
  stylusOnly: boolean;
  guideEm: boolean;
  guideFace: boolean;
  guideBaseline: boolean;
  guideCenter: boolean;
  /** X-Ray: 輪郭と制御点の透視 */
  xray: boolean;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
}

export const DEFAULT_PREFS: Readonly<Prefs> = {
  glass: true,
  stylusOnly: false,
  guideEm: true,
  guideFace: false,
  guideBaseline: true,
  guideCenter: false,
  xray: false,
  leftCollapsed: false,
  rightCollapsed: false,
};

export const PREFS_KEY = 'rhizochroma.prefs.v1';

export function sanitizePrefs(input: unknown): Prefs {
  const out: Prefs = { ...DEFAULT_PREFS };
  if (typeof input !== 'object' || input === null) return out;
  const o = input as Record<string, unknown>;
  for (const k of Object.keys(DEFAULT_PREFS) as (keyof Prefs)[]) {
    if (typeof o[k] === 'boolean') out[k] = o[k] as boolean;
  }
  return out;
}

export function loadPrefs(storage: KeyValueStorage): Prefs {
  try {
    const text = storage.getItem(PREFS_KEY);
    return sanitizePrefs(text === null ? null : JSON.parse(text));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(storage: KeyValueStorage, prefs: Prefs): boolean {
  try {
    storage.setItem(PREFS_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}
