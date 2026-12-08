import { customPresets, toStoredPreset, type PenPresetLibrary } from './presets';
import { validateProject, type Project, type ValidationResult } from './schema';

export interface SerializeOptions {
  /** false で cachedOutline を省く (rawPoints から再構築できるのでファイルを小さくできる)。既定 true */
  includeCachedOutline?: boolean;
  /** 渡すと、そのライブラリのカスタムプリセットをプロジェクトに同梱する (持ち運び用) */
  presetLibrary?: PenPresetLibrary;
  /** 整形出力 (既定 false) */
  pretty?: boolean;
}

export function serializeProject(project: Project, opts: SerializeOptions = {}): string {
  const out: Project = {
    ...project,
    canvases: Object.fromEntries(
      Object.entries(project.canvases).map(([key, c]) => [
        key,
        opts.includeCachedOutline === false
          ? {
              ...c,
              variants: c.variants.map((v) => ({ ...v, strokes: v.strokes.map(({ cachedOutline: _omit, ...s }) => s) })),
            }
          : c,
      ]),
    ),
  };
  if (opts.presetLibrary) out.penPresets = customPresets(opts.presetLibrary).map(toStoredPreset);
  return JSON.stringify(out, null, opts.pretty ? 2 : undefined);
}

/** JSON 文字列 → 検証済み Project。壊れた JSON も例外にせず errors で返す。 */
export function parseProject(text: string): ValidationResult<Project> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`JSON parse error: ${e instanceof Error ? e.message : String(e)}`] };
  }
  return validateProject(data);
}

// ---- 自動保存 ----

/** 自動保存先。ブラウザでは IndexedDB (createIndexedDbBackend)、テストではメモリ。 */
export interface AutosaveBackend {
  load(): Promise<string | null>;
  save(text: string): Promise<void>;
}

export class MemoryBackend implements AutosaveBackend {
  text: string | null = null;
  saves = 0;
  load(): Promise<string | null> {
    return Promise.resolve(this.text);
  }
  save(text: string): Promise<void> {
    this.text = text;
    this.saves++;
    return Promise.resolve();
  }
}

export interface AutosaverOptions {
  debounceMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  onError?: (e: unknown) => void;
}

/**
 * 変更のたびに schedule() を呼ぶと、debounceMs 後に 1 回だけ保存する。
 * 保存は直列化される。ページ離脱時などは flush() で即時保存する。
 */
export class Autosaver {
  readonly #getText: () => string;
  readonly #backend: AutosaveBackend;
  readonly #debounceMs: number;
  readonly #setTimer: (fn: () => void, ms: number) => unknown;
  readonly #clearTimer: (h: unknown) => void;
  readonly #onError: (e: unknown) => void;
  #handle: unknown = null;
  #chain: Promise<void> = Promise.resolve();

  constructor(getText: () => string, backend: AutosaveBackend, opts: AutosaverOptions = {}) {
    this.#getText = getText;
    this.#backend = backend;
    this.#debounceMs = opts.debounceMs ?? 1500;
    this.#setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.#clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.#onError = opts.onError ?? (() => undefined);
  }

  schedule(): void {
    if (this.#handle !== null) this.#clearTimer(this.#handle);
    this.#handle = this.#setTimer(() => {
      this.#handle = null;
      void this.#save();
    }, this.#debounceMs);
  }

  flush(): Promise<void> {
    if (this.#handle !== null) {
      this.#clearTimer(this.#handle);
      this.#handle = null;
    }
    return this.#save();
  }

  dispose(): void {
    if (this.#handle !== null) this.#clearTimer(this.#handle);
    this.#handle = null;
  }

  #save(): Promise<void> {
    this.#chain = this.#chain
      .then(() => this.#backend.save(this.#getText()))
      .catch((e: unknown) => this.#onError(e));
    return this.#chain;
  }
}

/** ブラウザ用 IndexedDB バックエンド (薄い層。Node のテストでは使わない)。 */
export function createIndexedDbBackend(dbName = 'rhizochroma', recordKey = 'autosave'): AutosaveBackend {
  const STORE = 'kv';
  const open = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const idb = globalThis.indexedDB as IDBFactory | undefined;
      if (!idb) {
        reject(new Error('IndexedDB is not available'));
        return;
      }
      const req = idb.open(dbName, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  return {
    async load() {
      const db = await open();
      try {
        return await new Promise<string | null>((resolve, reject) => {
          const r = db.transaction(STORE, 'readonly').objectStore(STORE).get(recordKey);
          r.onsuccess = () => resolve(typeof r.result === 'string' ? r.result : null);
          r.onerror = () => reject(r.error);
        });
      } finally {
        db.close();
      }
    },
    async save(text) {
      const db = await open();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).put(text, recordKey);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
  };
}
