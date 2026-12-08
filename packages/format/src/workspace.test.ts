import { describe, expect, it } from 'vitest';
import { rng } from './testUtil';
import {
  MAX_PROJECT_NAME_LENGTH,
  addProject,
  createWorkspace,
  deleteProject,
  deleteProjectSafe,
  duplicateProject,
  hasValidActive,
  removeProjById,
  renameProject,
  sanitizeWorkspace,
  setActiveProject,
  touchProject,
  uniqueProjectName,
  type ProjectMeta,
  type WorkspaceIndex,
} from './workspace';

const meta = (id: number, name = `p${id}`): ProjectMeta => ({ id, name, createdAt: 1, updatedAt: 1 });

describe('workspace: Lean 定理24 (deleteProjectSafe_valid) の写し', () => {
  it('任意の削除 (アクティブ・非アクティブ・存在しない・最後の 1 件) の後でも、有効なアクティブがある', () => {
    const rand = rng(41);
    for (let i = 0; i < 500; i++) {
      const n = 1 + Math.floor(rand() * 6);
      const projects = Array.from({ length: n }, (_, k) => meta(k + 1));
      const ws: WorkspaceIndex = { projects, activeId: 1 + Math.floor(rand() * n), nextId: n + 1 };
      expect(hasValidActive(ws)).toBe(true);
      const tid = Math.floor(rand() * (n + 2));
      const out = deleteProjectSafe(tid, meta(99), ws);
      expect(hasValidActive(out)).toBe(true);
    }
  });

  it('removeProj_preserves_other: 削除対象以外は残る', () => {
    const xs = [meta(1), meta(2), meta(3)];
    expect(removeProjById(2, xs).map((p) => p.id)).toEqual([1, 3]);
    expect(removeProjById(9, xs)).toEqual(xs);
  });

  it('アクティブを消すと残った先頭へ、非アクティブを消してもアクティブは変わらない', () => {
    const ws: WorkspaceIndex = { projects: [meta(1), meta(2), meta(3)], activeId: 2, nextId: 4 };
    expect(deleteProjectSafe(2, meta(9), ws).activeId).toBe(1);
    expect(deleteProjectSafe(3, meta(9), ws).activeId).toBe(2);
    expect(deleteProjectSafe(1, meta(9), ws).projects.map((p) => p.id)).toEqual([2, 3]);
  });

  it('最後の 1 件を消すと、代替 (fallback) だけが残ってアクティブになる。ID は再利用しない', () => {
    const ws = createWorkspace(5);
    const r = deleteProject(ws, 1, 9);
    expect(r.removed).toBe(true);
    expect(r.ws.projects).toHaveLength(1);
    expect(r.ws.projects[0]!.id).toBe(2); // 1 は再利用されない
    expect(r.ws.activeId).toBe(2);
    expect(r.fallback?.id).toBe(2);
    expect(r.ws.nextId).toBe(3);
    expect(hasValidActive(r.ws)).toBe(true);
  });

  it('補充が要らない削除では、nextId (ID の採番) を消費しない', () => {
    const ws = addProject(createWorkspace(1), 'B', 2).ws; // nextId = 3
    expect(deleteProject(ws, 2, 9).ws.nextId).toBe(3);
  });

  it('存在しない ID の削除は何もしない', () => {
    const ws = createWorkspace(5);
    expect(deleteProject(ws, 77, 9)).toEqual({ ws, removed: false, fallback: null });
  });
});

describe('workspace: 新規・名前変更・複製・切替', () => {
  it('新規: ID は単調増加し、名前が重複すれば「名前 (2)」にする', () => {
    let ws = createWorkspace(1, '手書き');
    const a = addProject(ws, '手書き', 2);
    ws = a.ws;
    expect(a.meta).toMatchObject({ id: 2, name: '手書き (2)' });
    const b = addProject(ws, '手書き', 3);
    expect(b.meta.name).toBe('手書き (3)');
    expect(b.ws.nextId).toBe(4);
    expect(addProject(ws, '', 4).meta.name).toBe('プロジェクト3');
  });

  it('名前変更: 前後空白を除き、空は不可、他と重複すれば自動で区別する。自分の名前のままは可', () => {
    let ws = createWorkspace(1, 'A');
    ws = addProject(ws, 'B', 2).ws;
    expect(renameProject(ws, 1, '   ')).toBeNull();
    expect(renameProject(ws, 99, 'X')).toBeNull();
    expect(renameProject(ws, 1, '  A  ')!.projects[0]!.name).toBe('A');
    expect(renameProject(ws, 1, 'B')!.projects[0]!.name).toBe('B (2)');
    const long = 'あ'.repeat(MAX_PROJECT_NAME_LENGTH + 20);
    expect(Array.from(renameProject(ws, 1, long)!.projects[0]!.name)).toHaveLength(MAX_PROJECT_NAME_LENGTH);
  });

  it('複製: 「〜のコピー」を新しい ID で追加する (元は変わらない)', () => {
    const ws = createWorkspace(1, '清書');
    const r = duplicateProject(ws, 1, 5)!;
    expect(r.meta).toMatchObject({ id: 2, name: '清書のコピー' });
    expect(r.ws.projects.map((p) => p.id)).toEqual([1, 2]);
    expect(r.ws.activeId).toBe(1); // 複製しただけではアクティブは変えない
    expect(duplicateProject(ws, 99, 5)).toBeNull();
  });

  it('切替・更新時刻', () => {
    const ws = addProject(createWorkspace(1), 'B', 2).ws;
    expect(setActiveProject(ws, 2)!.activeId).toBe(2);
    expect(setActiveProject(ws, 9)).toBeNull();
    expect(touchProject(ws, 2, 77).projects[1]!.updatedAt).toBe(77);
    expect(touchProject(ws, 2, 77).projects[0]!.updatedAt).toBe(1);
  });

  it('uniqueProjectName: 長い名前でも上限を超えない', () => {
    const long = 'あ'.repeat(MAX_PROJECT_NAME_LENGTH);
    const out = uniqueProjectName([meta(1, long)], long);
    expect(Array.from(out).length).toBeLessThanOrEqual(MAX_PROJECT_NAME_LENGTH);
    expect(out.endsWith(' (2)')).toBe(true);
  });
});

describe('workspace: 保存データの修復', () => {
  it('壊れた入力は null。有効な項目だけを残し、重複 ID を除き、アクティブと nextId を直す', () => {
    expect(sanitizeWorkspace(null)).toBeNull();
    expect(sanitizeWorkspace({})).toBeNull();
    expect(sanitizeWorkspace({ projects: [] })).toBeNull();
    expect(sanitizeWorkspace({ projects: [{ id: 'x' }, null, 5] })).toBeNull();
    const ws = sanitizeWorkspace({
      projects: [{ id: 3, name: 'A' }, { id: 3, name: 'dup' }, { id: 7, name: 'A' }, { id: 0, name: 'bad' }, { id: 9 }],
      activeId: 1234,
      nextId: 2,
    })!;
    expect(ws.projects.map((p) => [p.id, p.name])).toEqual([[3, 'A'], [7, 'A (2)'], [9, 'プロジェクト9']]);
    expect(ws.activeId).toBe(3);
    expect(ws.nextId).toBe(10);
    expect(hasValidActive(ws)).toBe(true);
  });
});
