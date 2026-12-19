import { DEFAULT_DB_NAME, STORE_KV, STORE_PROJECTS, STORE_WORKSPACE, idbDelete, idbGet, idbPut } from './idb';
import { sanitizeWorkspace, type WorkspaceIndex } from './workspace';

/** マルチプロジェクトの保存先。ブラウザでは IndexedDB、テストではメモリ。 */
export interface WorkspaceBackend {
  loadIndex(): Promise<WorkspaceIndex | null>;
  saveIndex(ws: WorkspaceIndex): Promise<void>;
  loadProject(id: number): Promise<string | null>;
  saveProject(id: number, text: string): Promise<void>;
  /** プロジェクト本文と、その Undo/Redo 履歴 (あれば) を消す。 */
  deleteProject(id: number): Promise<void>;
  /** Undo/Redo 履歴の保存レコード (history.ts の `serializeHistory` の出力)。無ければ null。 */
  loadHistory(id: number): Promise<string | null>;
  /** 履歴を保存する。null は「保存する履歴が無い」: 古いレコードを消す。 */
  saveHistory(id: number, text: string | null): Promise<void>;
  /** 単一プロジェクト時代 (version 1) の自動保存。初回起動時に最初のプロジェクトへ移行するために読む。 */
  loadLegacyAutosave(): Promise<string | null>;
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class MemoryWorkspaceBackend implements WorkspaceBackend {
  index: WorkspaceIndex | null = null;
  readonly texts = new Map<number, string>();
  readonly histories = new Map<number, string>();
  legacy: string | null = null;
  /** saveProject の呼び出し回数 */
  saves = 0;
  loadIndex(): Promise<WorkspaceIndex | null> {
    return Promise.resolve(this.index ? clone(this.index) : null);
  }
  saveIndex(ws: WorkspaceIndex): Promise<void> {
    this.index = clone(ws);
    return Promise.resolve();
  }
  loadProject(id: number): Promise<string | null> {
    return Promise.resolve(this.texts.get(id) ?? null);
  }
  saveProject(id: number, text: string): Promise<void> {
    this.texts.set(id, text);
    this.saves++;
    return Promise.resolve();
  }
  deleteProject(id: number): Promise<void> {
    this.texts.delete(id);
    this.histories.delete(id);
    return Promise.resolve();
  }
  loadHistory(id: number): Promise<string | null> {
    return Promise.resolve(this.histories.get(id) ?? null);
  }
  saveHistory(id: number, text: string | null): Promise<void> {
    if (text === null) this.histories.delete(id);
    else this.histories.set(id, text);
    return Promise.resolve();
  }
  loadLegacyAutosave(): Promise<string | null> {
    return Promise.resolve(this.legacy);
  }
}

const INDEX_KEY = 'index';
const LEGACY_KEY = 'autosave';
/** 履歴は `workspace` ストアに `history:<id>` で置く (DB のバージョンを上げずに済む。索引は `index` キー) */
const historyKey = (id: number) => `history:${id}`;

/** ブラウザ用 IndexedDB 実装。version 1 の `kv/autosave` は読み取り専用で残す (消さない)。 */
export function createIndexedDbWorkspaceBackend(dbName = DEFAULT_DB_NAME): WorkspaceBackend {
  return {
    async loadIndex() {
      return sanitizeWorkspace(await idbGet<unknown>(dbName, STORE_WORKSPACE, INDEX_KEY));
    },
    async saveIndex(ws) {
      await idbPut(dbName, STORE_WORKSPACE, INDEX_KEY, ws);
    },
    async loadProject(id) {
      const v = await idbGet<unknown>(dbName, STORE_PROJECTS, id);
      return typeof v === 'string' ? v : null;
    },
    async saveProject(id, text) {
      await idbPut(dbName, STORE_PROJECTS, id, text);
    },
    async deleteProject(id) {
      await idbDelete(dbName, STORE_PROJECTS, id);
      await idbDelete(dbName, STORE_WORKSPACE, historyKey(id));
    },
    async loadHistory(id) {
      const v = await idbGet<unknown>(dbName, STORE_WORKSPACE, historyKey(id));
      return typeof v === 'string' ? v : null;
    },
    async saveHistory(id, text) {
      if (text === null) await idbDelete(dbName, STORE_WORKSPACE, historyKey(id));
      else await idbPut(dbName, STORE_WORKSPACE, historyKey(id), text);
    },
    async loadLegacyAutosave() {
      const v = await idbGet<unknown>(dbName, STORE_KV, LEGACY_KEY);
      return typeof v === 'string' ? v : null;
    },
  };
}
