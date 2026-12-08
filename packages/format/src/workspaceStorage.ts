import { DEFAULT_DB_NAME, STORE_KV, STORE_PROJECTS, STORE_WORKSPACE, idbDelete, idbGet, idbPut } from './idb';
import { sanitizeWorkspace, type WorkspaceIndex } from './workspace';

/** マルチプロジェクトの保存先。ブラウザでは IndexedDB、テストではメモリ。 */
export interface WorkspaceBackend {
  loadIndex(): Promise<WorkspaceIndex | null>;
  saveIndex(ws: WorkspaceIndex): Promise<void>;
  loadProject(id: number): Promise<string | null>;
  saveProject(id: number, text: string): Promise<void>;
  deleteProject(id: number): Promise<void>;
  /** 単一プロジェクト時代 (version 1) の自動保存。初回起動時に最初のプロジェクトへ移行するために読む。 */
  loadLegacyAutosave(): Promise<string | null>;
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class MemoryWorkspaceBackend implements WorkspaceBackend {
  index: WorkspaceIndex | null = null;
  readonly texts = new Map<number, string>();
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
    return Promise.resolve();
  }
  loadLegacyAutosave(): Promise<string | null> {
    return Promise.resolve(this.legacy);
  }
}

const INDEX_KEY = 'index';
const LEGACY_KEY = 'autosave';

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
    },
    async loadLegacyAutosave() {
      const v = await idbGet<unknown>(dbName, STORE_KV, LEGACY_KEY);
      return typeof v === 'string' ? v : null;
    },
  };
}
