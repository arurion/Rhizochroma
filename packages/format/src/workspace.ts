/**
 * アプリ内マルチプロジェクトの索引 (純関数)。Lean 4 `WorkspaceState` (SPEC §6.3 定理24) の写し。
 * プロジェクト本体は別レコード (`projects` ストア) に JSON 文字列で持ち、ここは名前・ID・更新時刻と
 * 「アクティブなプロジェクト」だけを持つ。
 */
export interface ProjectMeta {
  id: number;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceIndex {
  projects: ProjectMeta[];
  /** 現在開いているプロジェクト。常に projects のどれかを指す (Lean: hasValidActive) */
  activeId: number;
  /** 次に割り当てるプロジェクト ID (単調増加。削除しても再利用しない) */
  nextId: number;
}

export const MAX_PROJECT_NAME_LENGTH = 60;
export const DEFAULT_PROJECT_NAME = 'プロジェクト';

export function normalizeProjectName(name: string): string {
  return Array.from(name.normalize('NFC').trim()).slice(0, MAX_PROJECT_NAME_LENGTH).join('');
}

/** 同名があれば「名前 (2)」「名前 (3)」… にして重複を避ける。 */
export function uniqueProjectName(projects: readonly ProjectMeta[], base: string): string {
  const root = normalizeProjectName(base) || DEFAULT_PROJECT_NAME;
  const taken = new Set(projects.map((p) => p.name));
  if (!taken.has(root)) return root;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate = `${Array.from(root).slice(0, MAX_PROJECT_NAME_LENGTH - suffix.length).join('')}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export function createWorkspace(now: number, name = `${DEFAULT_PROJECT_NAME}1`): WorkspaceIndex {
  const meta: ProjectMeta = { id: 1, name: normalizeProjectName(name) || `${DEFAULT_PROJECT_NAME}1`, createdAt: now, updatedAt: now };
  return { projects: [meta], activeId: 1, nextId: 2 };
}

/** Lean: hasValidActive */
export function hasValidActive(ws: WorkspaceIndex): boolean {
  return ws.projects.some((p) => p.id === ws.activeId);
}

/** Lean: removeProjById */
export function removeProjById(tid: number, xs: readonly ProjectMeta[]): ProjectMeta[] {
  return xs.filter((p) => p.id !== tid);
}

/**
 * Lean: deleteProjectSafe (定理24)。削除後も、必ず有効なアクティブプロジェクトがある。
 * - 1 件も残らなければ、代わりの fallback だけの索引にして、それをアクティブにする。
 * - アクティブを消したときは、残った先頭へ切り替える。それ以外のときはアクティブを変えない。
 */
export function deleteProjectSafe(tid: number, fallback: ProjectMeta, ws: WorkspaceIndex): WorkspaceIndex {
  const rest = removeProjById(tid, ws.projects);
  const head = rest[0];
  if (!head) return { ...ws, projects: [fallback], activeId: fallback.id, nextId: Math.max(ws.nextId, fallback.id + 1) };
  return { ...ws, projects: rest, activeId: ws.activeId === tid ? head.id : ws.activeId };
}

/** 削除の実用版: fallback を ID・名前を割り当てて作り、deleteProjectSafe に渡す。 */
export function deleteProject(
  ws: WorkspaceIndex,
  tid: number,
  now: number,
): { ws: WorkspaceIndex; removed: boolean; fallback: ProjectMeta | null } {
  const removed = ws.projects.some((p) => p.id === tid);
  if (!removed) return { ws, removed: false, fallback: null };
  const fallback: ProjectMeta = { id: ws.nextId, name: uniqueProjectName([], `${DEFAULT_PROJECT_NAME}${ws.nextId}`), createdAt: now, updatedAt: now };
  // nextId は、fallback が実際に使われたときだけ進む (deleteProjectSafe が更新する)
  const next = deleteProjectSafe(tid, fallback, ws);
  return { ws: next, removed: true, fallback: next.projects.some((p) => p.id === fallback.id) ? fallback : null };
}

export function addProject(ws: WorkspaceIndex, name: string, now: number): { ws: WorkspaceIndex; meta: ProjectMeta } {
  const meta: ProjectMeta = { id: ws.nextId, name: uniqueProjectName(ws.projects, name || `${DEFAULT_PROJECT_NAME}${ws.nextId}`), createdAt: now, updatedAt: now };
  return { ws: { ...ws, projects: [...ws.projects, meta], nextId: ws.nextId + 1 }, meta };
}

export function renameProject(ws: WorkspaceIndex, id: number, name: string): WorkspaceIndex | null {
  const clean = normalizeProjectName(name);
  if (clean === '' || !ws.projects.some((p) => p.id === id)) return null;
  const others = ws.projects.filter((p) => p.id !== id);
  const unique = uniqueProjectName(others, clean);
  return { ...ws, projects: ws.projects.map((p) => (p.id === id ? { ...p, name: unique } : p)) };
}

export function duplicateProject(ws: WorkspaceIndex, srcId: number, now: number): { ws: WorkspaceIndex; meta: ProjectMeta } | null {
  const src = ws.projects.find((p) => p.id === srcId);
  if (!src) return null;
  return addProject(ws, `${src.name}のコピー`, now);
}

export function setActiveProject(ws: WorkspaceIndex, id: number): WorkspaceIndex | null {
  return ws.projects.some((p) => p.id === id) ? { ...ws, activeId: id } : null;
}

export function touchProject(ws: WorkspaceIndex, id: number, now: number): WorkspaceIndex {
  return { ...ws, projects: ws.projects.map((p) => (p.id === id ? { ...p, updatedAt: now } : p)) };
}

/** 保存データを読み込んだとき用の修復。壊れた項目は捨て、ID の重複を除き、有効なアクティブを保証する。 */
export function sanitizeWorkspace(input: unknown): WorkspaceIndex | null {
  if (typeof input !== 'object' || input === null) return null;
  const o = input as Record<string, unknown>;
  if (!Array.isArray(o.projects)) return null;
  const seen = new Set<number>();
  const projects: ProjectMeta[] = [];
  for (const raw of o.projects as unknown[]) {
    if (typeof raw !== 'object' || raw === null) continue;
    const p = raw as Record<string, unknown>;
    if (typeof p.id !== 'number' || !Number.isInteger(p.id) || p.id < 1 || seen.has(p.id)) continue;
    seen.add(p.id);
    const name = typeof p.name === 'string' ? uniqueProjectName(projects, p.name) : uniqueProjectName(projects, `${DEFAULT_PROJECT_NAME}${p.id}`);
    projects.push({
      id: p.id,
      name,
      createdAt: typeof p.createdAt === 'number' && Number.isFinite(p.createdAt) ? p.createdAt : 0,
      updatedAt: typeof p.updatedAt === 'number' && Number.isFinite(p.updatedAt) ? p.updatedAt : 0,
    });
  }
  if (projects.length === 0) return null;
  const maxId = Math.max(...projects.map((p) => p.id));
  const activeId = typeof o.activeId === 'number' && projects.some((p) => p.id === o.activeId) ? o.activeId : projects[0]!.id;
  const nextId = typeof o.nextId === 'number' && Number.isInteger(o.nextId) && o.nextId > maxId ? o.nextId : maxId + 1;
  return { projects, activeId, nextId };
}
