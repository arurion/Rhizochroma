import { DEFAULT_HINT_PPEM, HINT_PPEM_CHOICES } from '@rhizochroma/exporter';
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
  /** 太字・細字の案を作るときの幅の変化量 [px] (0.5〜20) */
  weightStep: number;
  /** 書き出し時のグリッドフィッティング (ヒンティング)。手書きの造形を優先して既定はオフ (SPEC §3.3-C) */
  /** 枠の外 (EM スクエアの外) にも描ける広い紙にする (SPEC §3.3 大きなグリフ)。送り幅が 1000 を超える文字・枠の外にはみ出した線がある文字では、設定にかかわらず自動で広がる */
  bleed: boolean;
  /**
   * 形を整えるモードでドラッグしている間だけ、操作点の周りを拡大した小さなプレビュー窓を、ステージの上隅に出す
   * (指やカーソルで隠れる手元を見るため)。ON のときは編集ドラッグ中は常に出す (対象の大きさでは出し分けない)。
   */
  editLoupe: boolean;
  hinting: boolean;
  /** ヒンティングの仮想グリッドの ppem (HINT_PPEM_CHOICES のいずれか) */
  hintingPpem: number;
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
  weightStep: 3,
  bleed: false,
  editLoupe: true,
  hinting: false,
  hintingPpem: DEFAULT_HINT_PPEM,
};

export const PREFS_KEY = 'rhizochroma.prefs.v1';

export function sanitizePrefs(input: unknown): Prefs {
  const out: Prefs = { ...DEFAULT_PREFS };
  if (typeof input !== 'object' || input === null) return out;
  const o = input as Record<string, unknown>;
  const target = out as unknown as Record<string, boolean | number>;
  for (const k of Object.keys(DEFAULT_PREFS) as (keyof Prefs)[]) {
    const v = o[k];
    if (typeof DEFAULT_PREFS[k] === 'boolean' && typeof v === 'boolean') target[k] = v;
    else if (typeof DEFAULT_PREFS[k] === 'number' && typeof v === 'number' && Number.isFinite(v)) {
      if (k === 'hintingPpem') target[k] = (HINT_PPEM_CHOICES as readonly number[]).includes(v) ? v : DEFAULT_HINT_PPEM;
      else target[k] = k === 'weightStep' ? Math.min(Math.max(v, 0.5), 20) : v;
    }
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
