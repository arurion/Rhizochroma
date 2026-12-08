/** IndexedDB の薄い共通層 (ブラウザ専用)。1 つの DB に、用途ごとのオブジェクトストアを持つ。 */
export const DEFAULT_DB_NAME = 'rhizochroma';
/** version 1: `kv` のみ (単一プロジェクトの自動保存)。version 2: `projects` / `workspace` を追加 (マルチプロジェクト)。 */
export const DB_VERSION = 2;
export const STORE_KV = 'kv';
export const STORE_PROJECTS = 'projects';
export const STORE_WORKSPACE = 'workspace';

export function openRhizoDb(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const idb = globalThis.indexedDB as IDBFactory | undefined;
    if (!idb) {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = idb.open(dbName, DB_VERSION);
    // 既存の version 1 のデータ (kv の autosave) は残したまま、足りないストアだけを追加する
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of [STORE_KV, STORE_PROJECTS, STORE_WORKSPACE]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withDb<T>(dbName: string, fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await openRhizoDb(dbName);
  try {
    return await fn(db);
  } finally {
    db.close();
  }
}

export function idbGet<T>(dbName: string, store: string, key: IDBValidKey): Promise<T | undefined> {
  return withDb(
    dbName,
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const r = db.transaction(store, 'readonly').objectStore(store).get(key);
        r.onsuccess = () => resolve(r.result as T | undefined);
        r.onerror = () => reject(r.error);
      }),
  );
}

export function idbPut(dbName: string, store: string, key: IDBValidKey, value: unknown): Promise<void> {
  return withDb(
    dbName,
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}

export function idbDelete(dbName: string, store: string, key: IDBValidKey): Promise<void> {
  return withDb(
    dbName,
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}
