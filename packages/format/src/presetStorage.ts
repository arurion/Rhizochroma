import { builtinPresets, customPresets, normalizeLibrary, toStoredPreset, type PenPreset, type PenPresetLibrary } from './presets';

/** localStorage 互換の最小インターフェース (DOM 非依存。テストでは MemoryStorage を使う)。 */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const PRESET_STORAGE_KEY = 'rhizochroma.penPresets.v1';
export const PRESET_STORAGE_VERSION = 1;

/** 保存対象はカスタムのみ。標準プリセットは常にコードから再生成するので保存しない。 */
export function serializeCustomPresets(lib: PenPresetLibrary): string {
  return JSON.stringify({
    version: PRESET_STORAGE_VERSION,
    presets: customPresets(lib).map(toStoredPreset),
  });
}

/** 読み込み。保存データが無い・壊れている・版が違う場合も例外にせず、標準 4 種だけを返す。 */
export function loadPresetLibrary(storage: KeyValueStorage): PenPreset[] {
  try {
    const text = storage.getItem(PRESET_STORAGE_KEY);
    if (text === null) return builtinPresets();
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null) return builtinPresets();
    const o = parsed as { version?: unknown; presets?: unknown };
    if (o.version !== PRESET_STORAGE_VERSION) return builtinPresets();
    return normalizeLibrary(o.presets);
  } catch {
    return builtinPresets();
  }
}

/** 保存。容量超過・プライベートモード等の失敗は false を返す (呼び出し側で通知できる)。 */
export function savePresetLibrary(storage: KeyValueStorage, lib: PenPresetLibrary): boolean {
  try {
    storage.setItem(PRESET_STORAGE_KEY, serializeCustomPresets(lib));
    return true;
  } catch {
    return false;
  }
}

/** localStorage が使えない環境用のメモリ実装。 */
export class MemoryStorage implements KeyValueStorage {
  readonly #map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.#map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.#map.set(key, value);
  }
}
