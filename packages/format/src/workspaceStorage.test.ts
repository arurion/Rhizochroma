import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { DB_VERSION, STORE_KV, STORE_PROJECTS, STORE_WORKSPACE, openRhizoDb } from './idb';
import { createIndexedDbBackend } from './serializer';
import { MemoryWorkspaceBackend, createIndexedDbWorkspaceBackend } from './workspaceStorage';
import { addProject, createWorkspace } from './workspace';

let n = 0;
const freshName = () => `rhizo-test-${Date.now()}-${n++}`;

/** version 1 の DB (kv ストアのみ) を、旧アプリが作ったとおりに用意する。 */
function makeV1Db(name: string, autosave: string | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => {
      const db = req.result;
      if (autosave === null) {
        db.close();
        resolve();
        return;
      }
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(autosave, 'autosave');
      tx.oncomplete = () => (db.close(), resolve());
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
}

describe('MemoryWorkspaceBackend', () => {
  it('索引とプロジェクト本文を、独立に保存・読み出し・削除できる (索引は複製して保持)', async () => {
    const b = new MemoryWorkspaceBackend();
    expect(await b.loadIndex()).toBeNull();
    const ws = createWorkspace(1);
    await b.saveIndex(ws);
    ws.projects[0]!.name = '外から書き換え';
    expect((await b.loadIndex())!.projects[0]!.name).toBe('プロジェクト1');
    await b.saveProject(1, 'text');
    expect(await b.loadProject(1)).toBe('text');
    expect(b.saves).toBe(1);
    await b.deleteProject(1);
    expect(await b.loadProject(1)).toBeNull();
  });
});

describe('IndexedDB (fake-indexeddb): version 1 → 2 の移行', () => {
  it('旧 DB (kv/autosave) を開いて version 2 に上げても、既存の自動保存が消えず、新しいストアが増える', async () => {
    const name = freshName();
    await makeV1Db(name, '{"legacy":true}');
    const db = await openRhizoDb(name);
    expect(db.version).toBe(DB_VERSION);
    expect(Array.from(db.objectStoreNames).sort()).toEqual([STORE_KV, STORE_PROJECTS, STORE_WORKSPACE].sort());
    db.close();
    const backend = createIndexedDbWorkspaceBackend(name);
    expect(await backend.loadLegacyAutosave()).toBe('{"legacy":true}');
    expect(await backend.loadIndex()).toBeNull(); // まだ索引は無い → 初回起動として最初のプロジェクトへ移行する
  });

  it('旧 API (createIndexedDbBackend) も、version 2 の DB でそのまま動く (同じ DB を共有しても衝突しない)', async () => {
    const name = freshName();
    await makeV1Db(name, 'old');
    const legacy = createIndexedDbBackend(name);
    expect(await legacy.load()).toBe('old');
    await legacy.save('new');
    expect(await legacy.load()).toBe('new');
    expect(await createIndexedDbWorkspaceBackend(name).loadLegacyAutosave()).toBe('new');
  });

  it('新規インストール (DB が無い) でも作られ、索引とプロジェクトを保存・復元・削除できる', async () => {
    const b = createIndexedDbWorkspaceBackend(freshName());
    expect(await b.loadLegacyAutosave()).toBeNull();
    let ws = createWorkspace(1, '清書');
    ws = addProject(ws, '下書き', 2).ws;
    await b.saveIndex(ws);
    await b.saveProject(1, '{"a":1}');
    await b.saveProject(2, '{"b":2}');
    expect(await b.loadIndex()).toEqual(ws);
    expect(await b.loadProject(2)).toBe('{"b":2}');
    await b.deleteProject(2);
    expect(await b.loadProject(2)).toBeNull();
    expect(await b.loadProject(1)).toBe('{"a":1}');
  });

  it('壊れた索引は修復して読み込む (null や不正値は null を返し、呼び出し側が初期化する)', async () => {
    const name = freshName();
    const b = createIndexedDbWorkspaceBackend(name);
    const db = await openRhizoDb(name);
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(STORE_WORKSPACE, 'readwrite');
      tx.objectStore(STORE_WORKSPACE).put({ projects: [{ id: 4, name: 'X' }], activeId: 99 }, 'index');
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
    const ws = await b.loadIndex();
    expect(ws).toMatchObject({ activeId: 4, nextId: 5 });
    expect(ws!.projects[0]!.name).toBe('X');
  });
});

describe('Undo/Redo 履歴の保存レコード', () => {
  it('Memory: 本文とは独立に保存・読み出しでき、null で消え、プロジェクトを消すと一緒に消える', async () => {
    const b = new MemoryWorkspaceBackend();
    expect(await b.loadHistory(1)).toBeNull();
    await b.saveProject(1, 'p');
    await b.saveHistory(1, '{"h":1}');
    expect(await b.loadHistory(1)).toBe('{"h":1}');
    expect(b.saves).toBe(1); // 履歴の保存は本文の保存回数に数えない
    await b.saveHistory(1, null);
    expect(await b.loadHistory(1)).toBeNull();
    await b.saveHistory(1, '{"h":2}');
    await b.deleteProject(1);
    expect(await b.loadHistory(1)).toBeNull();
  });

  it('IndexedDB: 保存・上書き・null で削除・プロジェクト削除で連動削除。別プロジェクトと索引には影響しない', async () => {
    const name = freshName();
    const b = createIndexedDbWorkspaceBackend(name);
    const ws = addProject(createWorkspace(1, '清書'), '下書き', 2).ws;
    await b.saveIndex(ws);
    await b.saveProject(1, 'p1');
    await b.saveProject(2, 'p2');
    expect(await b.loadHistory(1)).toBeNull();
    await b.saveHistory(1, 'h1');
    await b.saveHistory(2, 'h2');
    await b.saveHistory(1, 'h1b');
    expect(await b.loadHistory(1)).toBe('h1b');
    expect(await b.loadHistory(2)).toBe('h2');
    expect(await b.loadIndex()).toEqual(ws); // `workspace` ストアに同居しても、索引は壊れない
    await b.saveHistory(1, null);
    expect(await b.loadHistory(1)).toBeNull();
    expect(await b.loadHistory(2)).toBe('h2');
    await b.deleteProject(2);
    expect(await b.loadProject(2)).toBeNull();
    expect(await b.loadHistory(2)).toBeNull();
    expect(await b.loadProject(1)).toBe('p1');
    expect(await b.loadIndex()).toEqual(ws);
  });

  it('IndexedDB: DB のバージョンは上げない (version 2 のまま。履歴のために古いタブの upgrade を止めない)', async () => {
    expect(DB_VERSION).toBe(2);
    const name = freshName();
    await createIndexedDbWorkspaceBackend(name).saveHistory(1, 'x');
    const db = await openRhizoDb(name);
    expect(db.version).toBe(2);
    expect(Array.from(db.objectStoreNames).sort()).toEqual([STORE_KV, STORE_PROJECTS, STORE_WORKSPACE].sort());
    db.close();
  });

  it('IndexedDB: 文字列でない値が入っていても例外にせず null として扱う', async () => {
    const name = freshName();
    const db = await openRhizoDb(name);
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(STORE_WORKSPACE, 'readwrite');
      tx.objectStore(STORE_WORKSPACE).put({ not: 'a string' }, 'history:7');
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
    expect(await createIndexedDbWorkspaceBackend(name).loadHistory(7)).toBeNull();
  });
});
