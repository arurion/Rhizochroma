import { DYNAMICS_RANGES } from '@rhizochroma/core';
import { MemoryStorage, MemoryWorkspaceBackend, PRESET_STORAGE_KEY, loadPresetLibrary, parseProject, serializeProject, createProject, type WorkspaceIndex } from '@rhizochroma/format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RawPoint } from '@rhizochroma/core';
import { StudioController, VARIANT_NAME_MAX } from './controller';

const raw = (n = 8, y = 300) => Array.from({ length: n }, (_, i) => ({ x: 100 + i * 40, y, t: i * 12, p: 0.5 }));

function make(opts: { workspace?: MemoryWorkspaceBackend } = {}) {
  const presetStorage = new MemoryStorage();
  const prefsStorage = new MemoryStorage();
  let t = 1_700_000_000_000;
  const c = new StudioController({
    presetStorage,
    prefsStorage,
    now: () => (t += 1000),
    ...(opts.workspace ? { workspace: opts.workspace, autosaveMs: 100 } : {}),
  });
  return { c, presetStorage, prefsStorage };
}

describe('StudioController: 文字', () => {
  it('addGlyphs: サロゲートペアを分裂させず、重複・既存・不正を仕分け、最後の文字を選択する', () => {
    const { c } = make();
    const lone = String.fromCharCode(0xd800);
    const r = c.addGlyphs(`あ𠮷😀あ${lone}`);
    expect(r.added).toEqual([0x3042, 0x20bb7, 0x1f600]);
    expect(r.invalid).toEqual([lone]);
    expect(c.currentKey).toBe('U+1F600');
    expect(c.addGlyphs('𠮷').existing).toEqual([0x20bb7]);
    expect(c.currentKey).toBe('U+20BB7');
    expect(c.glyphEntries().map((g) => g.key)).toEqual(['.notdef', 'U+3042', 'U+20BB7', 'U+1F600']);
  });

  it('selectGlyph: 存在しないキーは拒否', () => {
    const { c } = make();
    expect(c.selectGlyph('U+9999')).toBe(false);
  });
});

describe('StudioController: ペン (作業コピーとプリセット)', () => {
  it('既定は Velvet。太さ・手ブレ補正・詳細係数は範囲内に丸められ、プリセット自体は変わらない', () => {
    const { c } = make();
    expect(c.currentPreset.name).toBe('Velvet');
    expect(c.pen).toMatchObject({ baseWidth: 12, smoothing: 3 });
    expect(c.penDirty).toBe(false);
    c.setBaseWidth(999);
    c.setSmoothing(0);
    c.setDynamic('speedRef', 1);
    expect(c.pen.baseWidth).toBe(50);
    expect(c.pen.smoothing).toBe(1);
    expect(c.pen.dynamics.speedRef).toBe(DYNAMICS_RANGES.speedRef.min);
    expect(c.penDirty).toBe(true);
    expect(c.currentPreset.baseWidth).toBe(12); // 標準は不変
    c.resetPen();
    expect(c.penDirty).toBe(false);
  });

  it('標準プリセットの選択で作業コピーが入れ替わる (Meteor の確定係数)', () => {
    const { c } = make();
    const meteor = c.library.find((p) => p.name === 'Meteor')!;
    c.selectPreset(meteor.id);
    expect(c.pen).toMatchObject({ model: 'Meteor', baseWidth: 6, smoothing: 3 });
    expect(c.pen.dynamics).toMatchObject({ speedRef: 2500, exponent: 1.5, gainMult: 1.8, floorRatio: 0.35 });
    expect(c.selectPreset(424242)).toBe(false);
  });

  it('標準プリセットは上書き・削除できない', () => {
    const { c } = make();
    c.setBaseWidth(20);
    expect(c.overwriteCurrentPreset()).toEqual({ ok: false, reason: 'builtin-protected' });
    expect(c.deleteCurrentPreset()).toBe(false);
    expect(c.library.find((p) => p.name === 'Velvet')!.baseWidth).toBe(12);
  });

  it('名前を付けて保存 → 選択され、LocalStorage に永続化され、上書き・削除できる', () => {
    const { c, presetStorage } = make();
    c.setBaseWidth(20);
    c.setDynamic('minMult', 0.5);
    const r = c.savePresetAs('  太め  ');
    expect(r.ok).toBe(true);
    expect(c.currentPreset).toMatchObject({ name: '太め', isBuiltin: false, baseWidth: 20 });
    expect(c.penDirty).toBe(false);
    expect(loadPresetLibrary(presetStorage).some((p) => p.name === '太め' && p.dynamics.minMult === 0.5)).toBe(true);

    c.setBaseWidth(30);
    expect(c.overwriteCurrentPreset().ok).toBe(true);
    expect(c.currentPreset.baseWidth).toBe(30);
    expect(c.library.filter((p) => !p.isBuiltin)).toHaveLength(1);

    expect(c.savePresetAs('Velvet')).toEqual({ ok: false, reason: 'name-taken-builtin' });
    expect(c.savePresetAs('太め')).toEqual({ ok: false, reason: 'name-taken' });
    expect(c.savePresetAs('  ')).toEqual({ ok: false, reason: 'empty-name' });

    expect(c.deleteCurrentPreset()).toBe(true);
    expect(c.currentPreset.name).toBe('Velvet');
    expect(loadPresetLibrary(presetStorage).filter((p) => !p.isBuiltin)).toHaveLength(0);
    expect(presetStorage.getItem(PRESET_STORAGE_KEY)).toContain('"presets":[]');
  });

  it('起動時に保存済みカスタムプリセットが復元される', () => {
    const a = make();
    a.c.setBaseWidth(17);
    a.c.savePresetAs('マイペン');
    const b = new StudioController({ presetStorage: a.presetStorage, prefsStorage: new MemoryStorage() });
    expect(b.library.some((p) => p.name === 'マイペン' && p.baseWidth === 17)).toBe(true);
  });

  it('penOptions: 作業コピーの値と描く時点の canvasPx が自己完結で入る', () => {
    const { c } = make();
    c.setBaseWidth(15);
    c.setDynamic('swingMult', 2);
    const o = c.penOptions(360);
    expect(o).toMatchObject({ model: 'Velvet', baseWidth: 15, canvasPx: 360, minDist: 1 });
    expect(o.dynamics.swingMult).toBe(2);
  });
});

describe('StudioController: ストローク', () => {
  it('commitStroke: ペンと canvasPx を保存し、選択する。Undo / Redo で位置復元される', () => {
    const { c } = make();
    c.addGlyphs('あ');
    const s1 = c.commitStroke(raw(), 360)!;
    const s2 = c.commitStroke(raw(8, 400), 360)!;
    expect(s2.options.canvasPx).toBe(360);
    expect(s2.preset).toBe('Velvet');
    expect(c.selectedStrokeId).toBe(s2.id);
    c.deleteStroke(s1.id);
    expect(c.currentStrokes.map((s) => s.id)).toEqual([s2.id]);
    c.undo();
    expect(c.currentStrokes.map((s) => s.id)).toEqual([s1.id, s2.id]);
    c.undo();
    expect(c.selectedStrokeId).toBeNull(); // 消えたストロークの選択は外れる
    expect(c.commitStroke([], 360)).toBeNull();
  });

  it('applyPenToStroke: 今のペンを、描いた時点の canvasPx のまま適用する (Undo 可)', () => {
    const { c } = make();
    c.addGlyphs('あ');
    const s = c.commitStroke(raw(), 360)!;
    c.selectPreset(c.library.find((p) => p.name === 'Cobalt')!.id);
    c.setBaseWidth(30);
    expect(c.applyPenToStroke(s.id)).toBe(true);
    const after = c.currentStrokes[0]!;
    expect(after.options).toMatchObject({ model: 'Cobalt', baseWidth: 30, canvasPx: 360 });
    expect(after.preset).toBe('Cobalt');
    c.undo();
    expect(c.currentStrokes[0]!.options.model).toBe('Velvet');
    expect(c.applyPenToStroke(9999)).toBe(false);
  });

  it('toggleVisible / moveStroke / hover / select', () => {
    const { c } = make();
    c.addGlyphs('あ');
    const ids = [1, 2, 3].map((i) => c.commitStroke(raw(8, 100 * i), 360)!.id);
    expect(c.toggleVisible(ids[0]!)).toBe(true);
    expect(c.currentStrokes[0]!.visible).toBe(false);
    expect(c.moveStroke(ids[0]!, 1)).toBe(true);
    expect(c.currentStrokes.map((s) => s.id)).toEqual([ids[1], ids[0], ids[2]]);
    expect(c.moveStroke(ids[2]!, 1)).toBe(false); // すでに末尾
    c.setHoverStroke(ids[1]!);
    expect(c.hoverStrokeId).toBe(ids[1]);
    c.deleteStroke(ids[1]!);
    expect(c.hoverStrokeId).toBeNull();
  });
});

describe('StudioController: 設定・書き出し・読み込み', () => {
  it('prefs: 保存され、再起動後も復元される', () => {
    const a = make();
    a.c.setPrefs({ stylusOnly: true, glass: false });
    const b = new StudioController({ presetStorage: new MemoryStorage(), prefsStorage: a.prefsStorage });
    expect(b.prefs).toMatchObject({ stylusOnly: true, glass: false });
  });

  it('exportSvg: 現在の文字を EM スクエア SVG として出す (ファイル名は正規キー)', () => {
    const { c } = make();
    c.addGlyphs('𠮷');
    c.commitStroke(raw(), 360);
    const svg = c.exportSvg();
    expect(svg.name).toBe('U+20BB7.svg');
    expect(svg.text).toContain('viewBox="0 0 1000 1000"');
    expect(svg.text).toContain('<path');
  });

  it('exportOtf / fontCodePoints: ストロークのある文字だけ (非 BMP を含む)', () => {
    const { c } = make();
    c.addGlyphs('あ𠮷😀');
    c.selectGlyph('U+3042');
    c.commitStroke(raw(), 360);
    c.selectGlyph('U+20BB7');
    c.commitStroke(raw(), 360);
    expect(c.fontCodePoints()).toEqual([0x3042, 0x20bb7]);
    expect(c.exportOtf().buffer.byteLength).toBeGreaterThan(200);
  });

  it('プロジェクト JSON の往復: 読み込むと履歴は空になり、同梱カスタムプリセットが手元に追加される', () => {
    const a = make();
    a.c.addGlyphs('𠮷');
    a.c.commitStroke(raw(), 360);
    a.c.setBaseWidth(22);
    a.c.savePresetAs('持ち運び');
    const json = a.c.projectJson();

    const b = make();
    const r = b.c.importProject(json);
    expect(r).toMatchObject({ ok: true, addedPresets: 1 });
    expect(b.c.currentKey).toBe('U+20BB7');
    expect(b.c.currentStrokes).toHaveLength(1);
    expect(b.c.canRedo).toBe(false); // 履歴は空。ただし保存済みの画があるので、フォールバック Undo はできる
    expect(b.c.canUndo).toBe(true);
    expect(b.c.library.some((p) => p.name === '持ち運び')).toBe(true);
    expect(b.c.importProject('{oops')).toMatchObject({ ok: false });
    expect(b.c.currentStrokes).toHaveLength(1); // 失敗しても現状は壊れない
  });

  it('newProject: 空のプロジェクトに戻る', () => {
    const { c } = make();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    c.newProject();
    expect(c.glyphEntries().map((g) => g.key)).toEqual(['.notdef']);
    expect(c.currentKey).toBe('.notdef');
  });
});

describe('StudioController: 自動保存 (アクティブなプロジェクトへ)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('変更後に debounce して、いまのプロジェクトへ保存し、状態 saving → saved を通知する。保存内容から復元できる', async () => {
    const ws = new MemoryWorkspaceBackend();
    const { c } = make({ workspace: ws });
    await c.init();
    const states: string[] = [];
    c.subscribe((r) => r === 'save' && states.push(c.saveState));
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    expect(c.saveState).toBe('pending');
    await vi.advanceTimersByTimeAsync(500);
    expect(ws.saves).toBeGreaterThanOrEqual(1);
    expect(c.saveState).toBe('saved');
    expect(c.savedAt).not.toBeNull();
    expect(states[0]).toBe('saving');
    expect(states[states.length - 1]).toBe('saved');
    expect(ws.index!.projects[0]!.updatedAt).toBe(c.savedAt); // 索引の更新時刻も更新される

    const { c: c2 } = make({ workspace: ws });
    await c2.init();
    expect(c2.currentKey).toBe('U+3042');
    expect(c2.currentStrokes).toHaveLength(1);
  });

  it('保存の失敗は error 状態になり、例外でアプリを止めない', async () => {
    class Failing extends MemoryWorkspaceBackend {
      override saveProject(): Promise<void> {
        return Promise.reject(new Error('disk full'));
      }
    }
    const c = new StudioController({ presetStorage: new MemoryStorage(), prefsStorage: new MemoryStorage(), workspace: new Failing(), autosaveMs: 50 });
    await c.init();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    await vi.advanceTimersByTimeAsync(300);
    expect(c.saveState).toBe('error');
  });

  it('flush で即時保存する (ページ離脱時用)', async () => {
    const ws = new MemoryWorkspaceBackend();
    const { c } = make({ workspace: ws });
    await c.init();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    await c.flush();
    expect(ws.saves).toBe(1);
  });

  it('初回起動で、単一プロジェクト時代の自動保存があれば、最初のプロジェクトへ移行して復元する', async () => {
    const ws = new MemoryWorkspaceBackend();
    const old = make();
    old.c.addGlyphs('𠮷');
    old.c.commitStroke(raw(), 360);
    ws.legacy = old.c.projectJson();
    const { c } = make({ workspace: ws });
    await c.init();
    expect(c.currentKey).toBe('U+20BB7');
    expect(c.currentStrokes).toHaveLength(1);
    expect(c.projects).toHaveLength(1);
    expect(ws.index!.activeId).toBe(1);
    expect(ws.texts.get(1)).toBe(ws.legacy); // 旧データは最初のプロジェクトとして保存された
  });

  it('保存データが壊れていても、空のプロジェクトで起動できる (索引は保たれる)', async () => {
    const ws = new MemoryWorkspaceBackend();
    ws.index = { projects: [{ id: 3, name: '壊れた', createdAt: 1, updatedAt: 1 }], activeId: 3, nextId: 4 };
    ws.texts.set(3, '{oops');
    const { c } = make({ workspace: ws });
    await c.init();
    expect(c.activeProject?.name).toBe('壊れた');
    expect(c.glyphEntries().map((g) => g.key)).toEqual(['.notdef']);
    expect(c.project.metadata.title).toBe('壊れた');
  });
});

describe('StudioController: アプリ内マルチプロジェクト', () => {
  async function ready() {
    const ws = new MemoryWorkspaceBackend();
    const r = make({ workspace: ws });
    await r.c.init();
    return { ...r, ws };
  }
  const textOf = (ws: MemoryWorkspaceBackend, id: number) => {
    const p = parseProject(ws.texts.get(id)!);
    if (!p.ok) throw new Error('unreachable');
    return p.value;
  };

  it('新規作成: 空のプロジェクトが開き、前のプロジェクトの内容は保存される。切り替えて戻ると復元される', async () => {
    const { c, ws } = await ready();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    const created = await c.createProject('下書き');
    expect(created).toMatchObject({ id: 2, name: '下書き' });
    expect(c.activeProjectId).toBe(2);
    expect(c.glyphEntries().map((g) => g.key)).toEqual(['.notdef']); // 空
    expect(c.project.metadata.title).toBe('下書き');
    expect(Object.keys(textOf(ws, 1).canvases)).toContain('U+3042'); // 切替前に保存済み (flush)
    expect(await c.switchProject(1)).toBe(true);
    expect(c.currentKey).toBe('U+3042');
    expect(c.currentStrokes).toHaveLength(1);
    expect(await c.switchProject(1)).toBe(false); // すでに開いている
    expect(await c.switchProject(99)).toBe(false);
  });

  it('プロジェクトごとに内容と Undo 履歴が独立している', async () => {
    const { c } = await ready();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    await c.createProject('B');
    c.addGlyphs('い');
    c.commitStroke(raw(8, 200), 360);
    c.commitStroke(raw(8, 400), 360);
    await c.switchProject(1);
    expect(c.glyphEntries().map((g) => g.key)).toEqual(['.notdef', 'U+3042']);
    await c.switchProject(2);
    expect(c.currentStrokes).toHaveLength(2);
  });

  it('名前変更: 索引とプロジェクトの title (フォント名) に反映され、重複名は区別される', async () => {
    const { c, ws } = await ready();
    await c.createProject('B');
    expect(await c.renameProject(2, '  清書  ')).toBe(true);
    expect(c.activeProject?.name).toBe('清書');
    expect(c.project.metadata.title).toBe('清書'); // 開いているので即時反映
    expect(await c.renameProject(2, 'プロジェクト1')).toBe(true);
    expect(c.activeProject?.name).toBe('プロジェクト1 (2)');
    expect(await c.renameProject(1, '   ')).toBe(false);
    expect((await ws.loadIndex())!.projects.map((p) => p.name)).toEqual(['プロジェクト1', 'プロジェクト1 (2)']);
  });

  it('複製: 開いているプロジェクトの最新の状態 (未保存の分も) を新しいプロジェクトへコピー。複製は開かない。元とは独立', async () => {
    const { c, ws } = await ready();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360); // まだ保存されていない変更
    const dup = await c.duplicateProject(1);
    expect(dup).toMatchObject({ id: 2, name: 'プロジェクト1のコピー' });
    expect(c.activeProjectId).toBe(1);
    expect(Object.keys(textOf(ws, 2).canvases)).toContain('U+3042');
    expect(textOf(ws, 2).metadata.title).toBe('プロジェクト1のコピー');
    await c.switchProject(2);
    c.commitStroke(raw(8, 500), 360); // 複製側を変更
    await c.switchProject(1);
    expect(c.currentStrokes).toHaveLength(1); // 元は変わらない
    expect(await c.duplicateProject(99)).toBeNull();
  });

  it('Lean 定理24: 開いているプロジェクトを消すと別のプロジェクトへ切り替わる。最後の 1 件を消すと空のプロジェクトが補充される', async () => {
    const { c, ws } = await ready();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    await c.createProject('B');
    expect(await c.deleteProject(2)).toBe(true); // 開いている B を消す
    expect(c.activeProjectId).toBe(1);
    expect(c.currentKey).toBe('U+3042');
    expect(ws.texts.has(2)).toBe(false); // 本文も消える
    expect(c.projects.map((p) => p.id)).toEqual([1]);

    expect(await c.deleteProject(1)).toBe(true); // 最後の 1 件
    expect(c.projects).toHaveLength(1);
    expect(c.activeProjectId).toBe(3); // ID は再利用されない (2 は使用済み)
    expect(c.glyphEntries().map((g) => g.key)).toEqual(['.notdef']);
    expect(ws.texts.has(3)).toBe(true);
    expect((await ws.loadIndex())!.activeId).toBe(3);
    expect(await c.deleteProject(999)).toBe(false);
  });

  it('開いていないプロジェクトを消しても、開いているものは変わらない', async () => {
    const { c } = await ready();
    await c.createProject('B');
    c.addGlyphs('あ');
    expect(await c.deleteProject(1)).toBe(true);
    expect(c.activeProjectId).toBe(2);
    expect(c.currentKey).toBe('U+3042');
  });

  it('ファイルの取り込みは、いまのプロジェクトを置き換えず、新しいプロジェクトとして開く', async () => {
    const { c } = await ready();
    c.addGlyphs('あ');
    const other = make();
    other.c.addGlyphs('𠮷');
    other.c.commitStroke(raw(), 360);
    const r = await c.importAsNewProject(other.c.projectJson());
    expect(r.ok).toBe(true);
    expect(c.projects).toHaveLength(2);
    expect(c.currentKey).toBe('U+20BB7');
    await c.switchProject(1);
    expect(c.currentKey).toBe('U+3042'); // 元のプロジェクトは無傷
    expect(await c.importAsNewProject('{oops')).toMatchObject({ ok: false });
    expect(c.projects).toHaveLength(2);
  });

  it('索引は保存され、再起動後も同じプロジェクト一覧とアクティブが復元される', async () => {
    const { c, ws } = await ready();
    await c.createProject('B');
    await c.renameProject(2, 'B2');
    await c.flush();
    const { c: c2 } = make({ workspace: ws });
    await c2.init();
    expect(c2.projects.map((p) => p.name)).toEqual(['プロジェクト1', 'B2']);
    expect(c2.activeProjectId).toBe(2);
    const idx: WorkspaceIndex = (await ws.loadIndex())!;
    expect(idx.nextId).toBe(3);
    void serializeProject; void createProject;
  });
});

describe('StudioController: 採用候補・ゴミ箱・独立 Undo', () => {
  it('文字をゴミ箱へ → 一覧から消え、ゴミ箱に出る。表示中なら有効な文字へ切り替わり、復元で戻る。.notdef は不可', () => {
    const { c } = make();
    c.addGlyphs('あい');
    c.selectGlyph('U+3042');
    c.commitStroke(raw(), 360);
    expect(c.trashGlyph('U+3042')).toBe(true);
    expect(c.glyphEntries().map((g) => g.key)).toEqual(['.notdef', 'U+3044']);
    expect(c.trashedGlyphs().map((g) => g.key)).toEqual(['U+3042']);
    expect(c.currentKey).toBe('U+3044'); // 表示中の文字が消えたので、有効な文字へ
    expect(c.selectGlyph('U+3042')).toBe(false); // ゴミ箱の文字は選べない
    expect(c.trashGlyph('.notdef')).toBe(false);
    expect(c.restoreGlyph('U+3042')).toBe(true);
    c.selectGlyph('U+3042');
    expect(c.currentStrokes).toHaveLength(1); // 内容は消えていない
  });

  it('完全削除: 表示中の文字でも壊れず有効な文字へ切り替わる。.notdef は消せない', () => {
    const { c } = make();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    const seen: string[] = [];
    c.subscribe(() => seen.push(c.currentKey)); // 通知の時点で currentCanvas が存在すること
    expect(c.purgeGlyph('U+3042')).toBe(true);
    expect(c.currentKey).toBe('.notdef');
    expect(seen.every((k) => c.project.canvases[k] !== undefined)).toBe(true);
    expect(c.purgeGlyph('.notdef')).toBe(false);
  });

  it('ゴミ箱にある文字を追加し直すと、内容ごと復元される (restored に入る)', () => {
    const { c } = make();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    c.trashGlyph('U+3042');
    const r = c.addGlyphs('あ');
    expect(r).toMatchObject({ added: [], restored: [0x3042], existing: [] });
    expect(c.currentKey).toBe('U+3042');
    expect(c.currentStrokes).toHaveLength(1);
  });

  it('案: 新規は採用され、そこに描かれる。複製・切替・ゴミ箱・復元 (採用中の案は上書きしない)', () => {
    const { c } = make();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    const first = c.currentVariant.id;
    const dup = c.duplicateVariant();
    expect(c.currentVariant.id).toBe(dup.id);
    expect(c.currentStrokes).toHaveLength(1);
    c.commitStroke(raw(8, 400), 360); // 複製した案にだけ追加
    expect(c.currentStrokes).toHaveLength(2);
    c.setVariant(first);
    expect(c.currentStrokes).toHaveLength(1);
    expect(c.currentVariants.map((v) => v.id)).toEqual([first, dup.id]);

    c.trashVariant(dup.id);
    expect(c.currentTrashedVariants.map((v) => v.id)).toEqual([dup.id]);
    c.newVariant(); // いまは別の案を描いている
    const drawing = c.currentVariant.id;
    expect(c.restoreVariant(dup.id)).toBe(true);
    expect(c.currentVariant.id).toBe(drawing); // 上書きされない
    expect(c.currentTrashedVariants).toEqual([]);
  });

  it('最後の案をゴミ箱へ移すと、空の案が補充される。完全削除はゴミ箱の案だけ', () => {
    const { c } = make();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    const only = c.currentVariant.id;
    c.trashVariant(only);
    expect(c.currentVariants).toHaveLength(1);
    expect(c.currentStrokes).toEqual([]);
    expect(c.purgeVariant(c.currentVariant.id)).toBe(false); // 有効な案は消せない
    expect(c.purgeVariant(only)).toBe(true);
  });

  it('Undo/Redo は文字ごとに独立: 別の文字を Undo しても影響しない。切り替えると、その文字の履歴が使われる', () => {
    const { c } = make();
    c.addGlyphs('あい');
    c.selectGlyph('U+3042');
    c.commitStroke(raw(), 360);
    c.selectGlyph('U+3044');
    c.commitStroke(raw(8, 200), 360);
    c.commitStroke(raw(8, 400), 360);
    c.undo(); // い の最後の 1 画
    expect(c.currentStrokes).toHaveLength(1);
    c.selectGlyph('U+3042');
    expect(c.currentStrokes).toHaveLength(1); // あ は無傷
    expect(c.canRedo).toBe(false); // い の Redo は あ からは使えない
    c.undo();
    expect(c.currentStrokes).toHaveLength(0);
    c.selectGlyph('U+3044');
    expect(c.canRedo).toBe(true);
    c.redo();
    expect(c.currentStrokes).toHaveLength(2);
  });

  it('フォントに含まれる文字は、ゴミ箱でなく、採用中の案にストロークがあるものだけ', () => {
    const { c } = make();
    c.addGlyphs('あい𠮷');
    for (const k of ['U+3042', 'U+3044', 'U+20BB7']) {
      c.selectGlyph(k);
      c.commitStroke(raw(), 360);
    }
    c.selectGlyph('U+3044');
    c.newVariant(); // い の採用中の案は空
    c.trashGlyph('U+20BB7');
    expect(c.fontCodePoints()).toEqual([0x3042]);
    c.setVariant(c.currentVariants[0]!.id);
    expect(c.fontCodePoints()).toEqual([0x3042, 0x3044]);
  });
});

describe('StudioController: 太字・細字の案 (ウェイト変形)', () => {
  const widthOf = (c: StudioController) => {
    const pts = c.currentStrokes[0]!.cachedOutline!;
    const ys = pts.flatMap((x) => (x.type === 'Z' ? [] : [x.y]));
    return Math.max(...ys) - Math.min(...ys);
  };

  it('いまの案を元に、太字・細字の案を新しい採用候補として作る。元の案は変わらず、幅は太く/細くなる', () => {
    const { c } = make();
    c.addGlyphs('あ');
    c.selectPreset(c.library.find((p) => p.name === 'Cobalt')!.id);
    c.commitStroke(raw(), 360);
    const original = c.currentVariant.id;
    const base = widthOf(c);

    const bold = c.createWeightVariant('bold');
    expect(c.currentVariant.id).toBe(bold.id);
    expect(bold.name).toContain('太字');
    expect(c.currentStrokes[0]!.options.weightDelta).toBe(3);
    expect(widthOf(c)).toBeGreaterThan(base);
    expect(c.currentStrokes[0]!.rawPoints).toEqual(c.currentVariants.find((v) => v.id === original)!.strokes[0]!.rawPoints); // 非破壊

    c.setVariant(original);
    const light = c.createWeightVariant('light');
    expect(light.name).toContain('細字');
    expect(widthOf(c)).toBeLessThan(base);
    c.setVariant(original);
    expect(widthOf(c)).toBeCloseTo(base, 6); // 元の案は無傷
    expect(c.currentStrokes[0]!.options.weightDelta).toBeUndefined();
    expect(c.currentVariants).toHaveLength(3);
  });

  it('変化量は設定 (weightStep) で変えられ、範囲 0.5〜20 に収まる', () => {
    const { c } = make();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    c.setPrefs({ weightStep: 5 });
    c.createWeightVariant('bold');
    expect(c.currentStrokes[0]!.options.weightDelta).toBe(5);
    expect(new StudioController({ presetStorage: new MemoryStorage(), prefsStorage: Object.assign(new MemoryStorage(), {}) }).prefs.weightStep).toBe(3);
  });
});

describe('StudioController: 案の名前変更', () => {
  it('前後の空白を除いて改名する。空は拒否。Undo 履歴には載らない', () => {
    const { c } = make();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    const vid = c.currentVariant.id;
    expect(c.renameVariant(vid, '  清書  ')).toBe(true);
    expect(c.currentVariant.name).toBe('清書');
    expect(c.renameVariant(vid, '   ')).toBe(false);
    expect(c.currentVariant.name).toBe('清書');
    // 改名は履歴に載らない: Undo は直前の改名ではなく、最後の 1 画を取り消す
    c.undo();
    expect(c.currentStrokes).toHaveLength(0);
    expect(c.currentVariant.name).toBe('清書');
  });

  it('40 文字 (コードポイント) までに切り詰め、サロゲートペアを割らない', () => {
    const { c } = make();
    const vid = c.currentVariant.id;
    expect(c.renameVariant(vid, '𠮷'.repeat(50))).toBe(true);
    const name = c.currentVariant.name;
    expect(Array.from(name)).toHaveLength(VARIANT_NAME_MAX);
    expect(name).toBe('𠮷'.repeat(VARIANT_NAME_MAX));
    expect(/[\ud800-\udbff](?![\udc00-\udfff])/.test(name)).toBe(false); // 孤立したハイサロゲートが無い
  });
});

describe('StudioController: 部分修正 (sketchEdit)', () => {
  const patchPts = (xs: number[]) => xs.map((x, i) => ({ x, y: 300 - Math.sin((i / (xs.length - 1)) * Math.PI) * 60, t: i * 5, p: 0.5 }));
  const setup = () => {
    const { c } = make();
    c.addGlyphs('あ');
    c.selectPreset(1); // Velvet
    const s = c.commitStroke(raw(8), 1000)!;
    return { c, s };
  };

  it('対象にして描いた線で一部が置き換わる。画数・ID・書き順は変わらず、選択は保たれる', () => {
    const { c, s } = setup();
    expect(c.toggleSketchEdit(s.id)).toBe(true);
    expect(c.sketchTargetId).toBe(s.id);
    const before = c.currentStrokes[0]!.rawPoints.length;
    const r = c.commitStroke(patchPts([180, 240, 300]), 1000);
    expect(r?.id).toBe(s.id);
    expect(c.currentStrokes).toHaveLength(1);
    expect(c.selectedStrokeId).toBe(s.id);
    const pts = c.currentStrokes[0]!.rawPoints;
    expect(pts.length).not.toBe(before);
    expect(pts.every((p) => typeof p.w === 'number')).toBe(true); // 全点に太さが固定される
    expect(pts.some((p) => p.y < 300)).toBe(true); // 新しい軌跡が入っている
    expect(c.currentStrokes[0]!.cachedOutline?.length ?? 0).toBeGreaterThan(0);
  });

  it('1 回だけ有効: 成功したら解除され、次に描いた線は新しい 1 画になる', () => {
    const { c, s } = setup();
    c.toggleSketchEdit(s.id);
    c.commitStroke(patchPts([180, 220, 260, 300]), 1000);
    expect(c.sketchTargetId).toBeNull();
    c.commitStroke(raw(6, 500), 1000);
    expect(c.currentStrokes).toHaveLength(2);
  });

  it('Undo で元の rawPoints (固定幅なし) に戻り、Redo で修正後に戻る', () => {
    const { c, s } = setup();
    const original = JSON.parse(JSON.stringify(c.currentStrokes[0]!.rawPoints));
    c.toggleSketchEdit(s.id);
    c.commitStroke(patchPts([180, 220, 260, 300]), 1000);
    const edited = JSON.parse(JSON.stringify(c.currentStrokes[0]!.rawPoints));
    expect(c.undo()).toBe(true);
    expect(c.currentStrokes[0]!.rawPoints).toEqual(original);
    expect(c.currentStrokes[0]!.rawPoints.some((p) => 'w' in p)).toBe(false);
    expect(c.redo()).toBe(true);
    expect(c.currentStrokes[0]!.rawPoints).toEqual(edited);
  });

  it('もう一度押すと解除。別の画を選ぶ・文字を切り替えると解除される', () => {
    const { c, s } = setup();
    const s2 = c.commitStroke(raw(6, 500), 1000)!;
    c.toggleSketchEdit(s.id);
    expect(c.toggleSketchEdit(s.id)).toBe(false);
    expect(c.sketchTargetId).toBeNull();
    c.toggleSketchEdit(s.id);
    c.selectStroke(s2.id);
    expect(c.sketchTargetId).toBeNull();
    c.selectStroke(s.id); // 選び直しても、勝手に再開しない
    expect(c.sketchTargetId).toBeNull();
    c.toggleSketchEdit(s.id);
    c.addGlyphs('い');
    expect(c.sketchTargetId).toBeNull();
    expect(c.toggleSketchEdit(9999)).toBe(false);
  });

  it('修正できない線 (始点と終点が同じ位置) は何も変えず、sketchFailed を通知して解除する', () => {
    const { c, s } = setup();
    const reasons: string[] = [];
    c.subscribe((r) => reasons.push(r));
    const before = JSON.parse(JSON.stringify(c.currentStrokes[0]!.rawPoints));
    c.toggleSketchEdit(s.id);
    expect(c.commitStroke([{ x: 200, y: 300, t: 0 }, { x: 200, y: 330, t: 9 }], 1000)).toBeNull();
    expect(reasons).toContain('sketchFailed');
    expect(c.currentStrokes[0]!.rawPoints).toEqual(before);
    expect(c.sketchTargetId).toBeNull();
    expect(c.currentStrokes).toHaveLength(1);
    expect(c.canUndo).toBe(true); // 履歴に載っていない (最初の 1 画の取り消しは残る)
  });

  it('失敗の理由が分かる: 離れすぎ (too-far) / 同じ場所 (same-spot) / 短すぎ (too-few)。成功すると消える', () => {
    const { c, s } = setup();
    const fail = (pts: { x: number; y: number; t: number }[]) => {
      c.toggleSketchEdit(s.id);
      expect(c.commitStroke(pts, 1000)).toBeNull();
      return c.sketchFailureReason;
    };
    expect(fail([{ x: 200, y: 600, t: 0 }, { x: 300, y: 450, t: 9 }, { x: 340, y: 300, t: 18 }])).toBe('too-far'); // 始点が元の線から 300 EM 離れている
    expect(fail([{ x: 200, y: 300, t: 0 }, { x: 200, y: 330, t: 9 }])).toBe('same-spot');
    expect(fail([{ x: 200, y: 300, t: 0 }])).toBe('too-few');
    c.toggleSketchEdit(s.id);
    expect(c.commitStroke(patchPts([180, 240, 300]), 1000)).not.toBeNull();
    expect(c.sketchFailureReason).toBeNull();
  });

  it('今のペンを適用 (applyPenToStroke) すると固定された幅は外れ、新しいペンで計算し直す', () => {
    const { c, s } = setup();
    c.toggleSketchEdit(s.id);
    c.commitStroke(patchPts([180, 220, 260, 300]), 1000);
    expect(c.currentStrokes[0]!.rawPoints.every((p) => 'w' in p)).toBe(true);
    c.applyPenToStroke(s.id);
    expect(c.currentStrokes[0]!.rawPoints.some((p) => 'w' in p)).toBe(false);
    expect(c.undo()).toBe(true); // 固定を外したことも Undo できる
    expect(c.currentStrokes[0]!.rawPoints.every((p) => 'w' in p)).toBe(true);
  });

  it('太字の案: 固定幅のストロークにも weightDelta が足される', () => {
    const { c, s } = setup();
    c.toggleSketchEdit(s.id);
    c.commitStroke(patchPts([180, 220, 260, 300]), 1000);
    c.createWeightVariant('bold');
    expect(c.currentStrokes[0]!.options.weightDelta).toBe(3);
    expect(c.currentStrokes[0]!.rawPoints.every((p) => 'w' in p)).toBe(true);
  });
});

describe('StudioController: 形を整える (平行移動・頂点移動)', () => {
  const setup = () => {
    const { c } = make();
    c.addGlyphs('あ');
    c.selectPreset(1); // Velvet
    const s = c.commitStroke(raw(8), 1000)!;
    return { c, s };
  };
  const pts = (c: StudioController) => c.currentStrokes[0]!.rawPoints;

  it('togglePathEdit: 入る→選択される / もう一度で解除 / 部分修正とは排他 / 選択を変えると解除', () => {
    const { c, s } = setup();
    const s2 = c.commitStroke(raw(6, 500), 1000)!;
    expect(c.togglePathEdit(s.id)).toBe(true);
    expect(c.pathEditTargetId).toBe(s.id);
    expect(c.selectedStrokeId).toBe(s.id);
    c.toggleSketchEdit(s.id); // 部分修正に切り替えると形を整えるは解除
    expect(c.pathEditTargetId).toBeNull();
    expect(c.sketchTargetId).toBe(s.id);
    c.togglePathEdit(s.id); // 逆も同じ
    expect(c.sketchTargetId).toBeNull();
    expect(c.pathEditTargetId).toBe(s.id);
    expect(c.togglePathEdit(s.id)).toBe(false);
    c.togglePathEdit(s.id);
    c.selectStroke(s2.id);
    expect(c.pathEditTargetId).toBeNull();
    c.selectStroke(s.id); // 選び直しても勝手に再開しない
    expect(c.pathEditTargetId).toBeNull();
    c.togglePathEdit(s.id);
    c.addGlyphs('い');
    expect(c.pathEditTargetId).toBeNull();
    expect(c.togglePathEdit(9999)).toBe(false);
  });

  it('translateStroke: 全点が動き、太さ・時刻は変わらない。1 回の Undo で戻る', () => {
    const { c, s } = setup();
    const before = JSON.parse(JSON.stringify(pts(c))) as RawPoint[];
    expect(c.translateStroke(s.id, 25, -10)).toBe(true);
    pts(c).forEach((p, i) => {
      expect(p.x).toBe(before[i]!.x + 25);
      expect(p.y).toBe(before[i]!.y - 10);
      expect(p.t).toBe(before[i]!.t);
    });
    expect(c.currentStrokes).toHaveLength(1);
    expect(c.undo()).toBe(true);
    expect(pts(c)).toEqual(before);
    expect(c.redo()).toBe(true);
    expect(pts(c)[0]!.x).toBe(before[0]!.x + 25);
  });

  it('translateStroke: 0 移動・非有限・存在しない ID は何もしない (履歴に載せない)', () => {
    const { c, s } = setup();
    expect(c.translateStroke(s.id, 0, 0)).toBe(false);
    expect(c.translateStroke(s.id, Number.NaN, 1)).toBe(false);
    expect(c.translateStroke(999, 1, 1)).toBe(false);
    expect(c.undo()).toBe(true); // 最初の 1 画の取り消しだけが履歴にある
    expect(c.currentStrokes).toHaveLength(0);
  });

  it('bendStroke: 動かした点は (dx, dy) 動き、太さは編集前のまま固定される。Undo で固定なしの元の形へ', () => {
    const { c, s } = setup();
    const before = JSON.parse(JSON.stringify(pts(c))) as RawPoint[];
    expect(c.bendStroke(s.id, 3, 0, 80)).toBe(true);
    expect(pts(c)[3]!.y).toBe(before[3]!.y + 80);
    expect(pts(c).every((p) => typeof p.w === 'number')).toBe(true);
    expect(pts(c)[2]!.y).toBeGreaterThan(before[2]!.y); // 前後の点も追従
    expect(c.bendStroke(s.id, 99, 0, 1)).toBe(false);
    expect(c.undo()).toBe(true);
    expect(pts(c)).toEqual(before);
  });

  it('nudgeStroke: 連続した微調整 (800ms 以内) は 1 回の Undo にまとまる。間が空く・他の変更があれば別々', () => {
    const { c, s } = setup();
    const before = JSON.parse(JSON.stringify(pts(c))) as RawPoint[];
    expect(c.nudgeStroke(s.id, 1, 0, 1000)).toBe(true);
    expect(c.nudgeStroke(s.id, 1, 0, 1300)).toBe(true);
    expect(c.nudgeStroke(s.id, 0, 10, 1600)).toBe(true);
    expect(pts(c)[0]!.x).toBe(before[0]!.x + 2);
    expect(pts(c)[0]!.y).toBe(before[0]!.y + 10);
    expect(c.undo()).toBe(true); // 3 回の微調整が 1 回で戻る
    expect(pts(c)).toEqual(before);
    expect(c.redo()).toBe(true);
    expect(pts(c)[0]!.x).toBe(before[0]!.x + 2);
    // 間が空いたら別の履歴
    c.nudgeStroke(s.id, 1, 0, 10_000);
    c.nudgeStroke(s.id, 1, 0, 20_000);
    expect(pts(c)[0]!.x).toBe(before[0]!.x + 4);
    c.undo();
    expect(pts(c)[0]!.x).toBe(before[0]!.x + 3);
  });

  it('nudgeStroke: 間に別の変更 (曲げ・別の画の追加) があれば、まとめずに別の履歴にする', () => {
    const { c, s } = setup();
    const orig = JSON.parse(JSON.stringify(pts(c))) as RawPoint[];
    c.nudgeStroke(s.id, 1, 0, 1000);
    c.commitStroke(raw(6, 500), 1000); // 別の画を追加
    c.nudgeStroke(s.id, 1, 0, 1100); // 800ms 以内でも、間に変更があるので別の履歴
    expect(c.currentStrokes).toHaveLength(2);
    expect(c.currentStrokes[0]!.rawPoints[0]!.x).toBe(orig[0]!.x + 2);
    c.undo(); // 2 回目の微調整だけが戻る
    expect(c.currentStrokes[0]!.rawPoints[0]!.x).toBe(orig[0]!.x + 1);
    expect(c.currentStrokes).toHaveLength(2);
  });

  it('nudgeStroke: 0 移動・非有限・存在しない ID は false', () => {
    const { c, s } = setup();
    expect(c.nudgeStroke(s.id, 0, 0)).toBe(false);
    expect(c.nudgeStroke(s.id, Number.NaN, 1)).toBe(false);
    expect(c.nudgeStroke(999, 1, 1)).toBe(false);
  });
});

describe('StudioController: 書き出しの合字', () => {
  it('合字の規則を書き出し、書き出せない規則 (構成文字のグリフが無い) は警告で伝える', () => {
    const { c } = make();
    c.addGlyphs('よ');
    c.commitStroke(raw(), 360);
    const json = JSON.parse(c.projectJson(false)) as { canvases: Record<string, unknown>; ligatures?: unknown[] };
    // 専用グリフ「より」(り は未作成) と、構成文字がそろった「よよ」
    const yo = json.canvases['U+3088'] as Record<string, unknown>;
    const liga = (seq: number[], name: string, label: string) => ({ ...JSON.parse(JSON.stringify(yo)), glyphName: name, unicode: null, label });
    json.canvases['liga:U+3088+U+308A'] = liga([0x3088, 0x308a], 'uni3088_uni308A', 'より');
    json.canvases['liga:U+3088+U+3088'] = liga([0x3088, 0x3088], 'uni3088_uni3088', 'よよ');
    json.ligatures = [
      { sequence: [0x3088, 0x308a], target: 'liga:U+3088+U+308A' },
      { sequence: [0x3088, 0x3088], target: 'liga:U+3088+U+3088' },
    ];
    // 読み込み時、ストローク ID の重複を避けるため複製したストロークの ID を振り直す
    let id = 1000;
    for (const k of ['liga:U+3088+U+308A', 'liga:U+3088+U+3088']) for (const v of (json.canvases[k] as { variants: { strokes: { id: number }[] }[] }).variants) for (const s of v.strokes) s.id = id++;
    expect(c.importProject(JSON.stringify(json)).ok).toBe(true);
    const out = c.exportOtf();
    expect(out.ligatureCount).toBe(1);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toContain('「り」');
    expect(out.buffer.byteLength).toBeGreaterThan(0);
  });

  it('合字が無ければ、ligatureCount は 0 で警告も無い', () => {
    const { c } = make();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    const out = c.exportOtf();
    expect(out.ligatureCount).toBe(0);
    expect(out.warnings).toEqual([]);
  });
});

describe('StudioController: 合字 (UI の土台)', () => {
  const draw = (c: StudioController, ch: string) => {
    c.addGlyphs(ch);
    c.commitStroke(raw(), 360);
  };

  it('addLigature: 専用グリフを作って開く。一覧に出て、kind は liga。同じ並びは exists', () => {
    const { c } = make();
    const r = c.addLigature('より');
    expect(r).toEqual({ ok: true, key: 'liga:U+3088+U+308A', created: true });
    expect(c.currentKey).toBe('liga:U+3088+U+308A');
    expect(c.glyphEntries().find((g) => g.key === r.key)).toMatchObject({ kind: 'liga', label: 'より', codePoint: null });
    expect(c.ligatureEntries()).toEqual([expect.objectContaining({ label: 'より', own: true, targetLabel: '専用グリフ', strokeCount: 0, trashed: false })]);
    c.selectGlyph('.notdef');
    expect(c.addLigature(' より ')).toEqual({ ok: false, reason: 'exists', key: 'liga:U+3088+U+308A' });
    expect(c.currentKey).toBe('liga:U+3088+U+308A'); // 既存のものを開く
  });

  it('addLigature: 置換先の既存の文字 (より → ゟ)。無ければそのグリフも作る', () => {
    const { c } = make();
    const r = c.addLigature('より', 'ゟ');
    expect(r).toEqual({ ok: true, key: 'U+309F', created: true });
    expect(c.currentKey).toBe('U+309F');
    expect(c.ligatureEntries()[0]).toMatchObject({ own: false, targetLabel: 'ゟ', target: 'U+309F' });
    expect(c.glyphEntries().some((g) => g.key === 'liga:U+3088+U+308A')).toBe(false);
  });

  it('addLigature: 不正な入力 (1 文字・25 文字・置換先が 2 文字)', () => {
    const { c } = make();
    expect(c.addLigature('あ')).toEqual({ ok: false, reason: 'invalid' });
    expect(c.addLigature('あ'.repeat(25))).toEqual({ ok: false, reason: 'invalid' });
    expect(c.addLigature('')).toEqual({ ok: false, reason: 'invalid' });
    expect(c.addLigature('より', 'ゟゟ')).toEqual({ ok: false, reason: 'bad-target' });
    expect(c.ligatureEntries()).toEqual([]);
    expect(c.addLigature('あいうえおかきくけこさしすせそ').ok).toBe(true); // 14 文字も可 (上限は 24)
    expect(c.ligatureEntries()).toHaveLength(1);
  });

  it('removeLigature: 専用グリフはゴミ箱へ (描いた内容は残る)、既存の文字への置換は規則だけ外す', () => {
    const { c } = make();
    c.addLigature('より');
    c.commitStroke(raw(), 360);
    expect(c.removeLigature([0x3088, 0x308a])).toBe(true);
    expect(c.ligatureEntries()).toEqual([]);
    expect(c.trashedGlyphs().map((g) => g.key)).toEqual(['liga:U+3088+U+308A']);
    expect(c.trashedGlyphs()[0]!.strokeCount).toBe(1);
    c.addLigature('かき', 'ゟ');
    expect(c.removeLigature([0x304b, 0x304d])).toBe(true);
    expect(c.glyphEntries().some((g) => g.key === 'U+309F')).toBe(true);
  });

  it('underlay (下絵ガイド): 専用グリフと置換先で、構成文字ごとのスロットと描画を返す。通常の文字は null', () => {
    const { c } = make();
    draw(c, 'よ');
    c.addLigature('より'); // り は未作成
    const u = c.underlay()!;
    expect(u.map((s) => [s.slot, s.count, s.label, s.strokes.length])).toEqual([[0, 2, 'よ', 1], [1, 2, 'り', 0]]);
    c.addLigature('よよ', 'ゟ'); // 置換先のゟを開いている
    expect(c.currentKey).toBe('U+309F');
    expect(c.underlay()!.map((s) => s.label)).toEqual(['よ', 'よ']);
    c.selectGlyph('U+3088');
    expect(c.underlay()).toBeNull();
  });
});

describe('StudioController: コードポイント表記での文字追加', () => {
  it('addGlyphs: U+ / 0x / 範囲で追加できる。無効な値は invalid に返す', () => {
    const { c } = make();
    const r = c.addGlyphs('U+3042 0x20BB7, U+3044..U+3045 U+D800 0x110000');
    expect(r.added).toEqual([0x3042, 0x20bb7, 0x3044, 0x3045]);
    expect(r.invalid).toEqual(['U+D800', '0x110000']);
    expect(c.glyphEntries().map((g) => g.key)).toEqual(expect.arrayContaining(['U+3042', 'U+20BB7', 'U+3044', 'U+3045']));
    expect(c.addGlyphs('U').added).toEqual([0x55]); // 単独の U は文字
  });

  it('addLigature: 構成文字・置換先もコードポイント表記で入力できる', () => {
    const { c } = make();
    expect(c.addLigature('U+3088 U+308A', 'U+309F')).toEqual({ ok: true, key: 'U+309F', created: true });
    expect(c.ligatureEntries()[0]).toMatchObject({ label: 'より', target: 'U+309F' });
    expect(c.addLigature('U+D800 U+3042')).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('StudioController: 試し打ち (trialText)', () => {
  it('入力 (コードポイント表記も可) を、書き出したフォントを読み戻して解析する: 合字・通常・.notdef・無効な値', () => {
    const { c } = make();
    c.addGlyphs('よ');
    c.commitStroke(raw(), 360);
    c.addGlyphs('り');
    c.commitStroke(raw(), 360);
    c.addLigature('より');
    c.commitStroke(raw(), 360); // 専用グリフにも描く
    const r = c.trialText('よりU+3042 U+D800');
    expect(r.text).toBe('よりあ');
    expect(r.invalid).toEqual(['U+D800']);
    expect(r.items.map((x) => [x.text, x.kind])).toEqual([['より', 'ligature'], ['あ', 'notdef']]);
    expect(r.items[0]!.glyphName).toBe('uni3088_uni308A');
    expect(r.buffer.byteLength).toBeGreaterThan(0);
    expect(r.warnings).toEqual([]);
  });

  it('合字を書き出せないとき (構成文字のグリフが無い) は、警告を返し、合字にならない', () => {
    const { c } = make();
    c.addGlyphs('よ');
    c.commitStroke(raw(), 360);
    c.addLigature('より');
    c.commitStroke(raw(), 360);
    const r = c.trialText('より');
    expect(r.items.map((x) => x.kind)).toEqual(['char', 'notdef']);
    expect(r.warnings).toHaveLength(1);
  });
});

describe('StudioController: フォントの設定 (作業用のプロジェクト名とは別)', () => {
  const drawA = (c: StudioController) => {
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
  };

  it('setFontSettings / fontSettings: 保存され、プロジェクト名とは独立。変わらなければ false', () => {
    const { c } = make();
    expect(c.fontSettings).toEqual({});
    expect(c.setFontSettings({ familyName: '手書き体', weightClass: 500 })).toBe(true);
    expect(c.fontSettings).toEqual({ familyName: '手書き体', weightClass: 500 });
    expect(c.setFontSettings({ familyName: '手書き体' })).toBe(false);
    expect(c.setFontSettings({ familyName: '' })).toBe(true);
    expect(c.fontSettings).toEqual({ weightClass: 500 });
  });

  it('resolveFont: 書き出される名前を試算する。draft は保存されない', () => {
    const { c } = make();
    const base = c.resolveFont();
    expect(base.names.postScriptName).toMatch(/^[\x21-\x7e]+$/);
    const r = c.resolveFont({ familyName: '日本語 Hand', fileName: '手書き' });
    expect(r.names).toMatchObject({ familyEn: 'Hand', familyLocal: '日本語 Hand', postScriptName: 'Hand-Regular' });
    expect(r.fileName).toBe('手書き.otf');
    expect(c.fontSettings).toEqual({}); // 保存していない
    expect(c.resolveFont({ postScriptName: '手書き' }).names.postScriptName).toBe(base.names.postScriptName); // 使えない PostScript 名は自動へ
  });

  it('exportOtf: ファイル名は設定の出力ファイル名 (既定は PostScript 名)。日本語のファイル名も可', () => {
    const { c } = make();
    drawA(c);
    expect(c.exportOtf().name).toMatch(/^[\x21-\x7e]+\.otf$/);
    expect(c.exportOtf().name).toBe(`${c.resolveFont().names.postScriptName}.otf`);
    c.setFontSettings({ fileName: '手書き体' });
    expect(c.exportOtf().name).toBe('手書き体.otf');
    c.setFontSettings({ fileName: 'my/font.otf' });
    expect(c.exportOtf().name).toBe('myfont.otf');
  });

  it('日本語のプロジェクト名・フォント名でも、書き出したフォントを読み戻せる (OTS が拒否する CFF 名にならない)', () => {
    const { c } = make();
    drawA(c);
    // 作業用のプロジェクト名を日本語にする (書き出しの JSON のタイトルを書き換えて読み込み直す)
    const json = JSON.parse(c.projectJson(false)) as { metadata: { title: string } };
    json.metadata.title = 'プロジェクト32';
    expect(c.importProject(JSON.stringify(json)).ok).toBe(true);
    expect(c.resolveFont().names.familyLocal).toBe('プロジェクト32');
    c.setFontSettings({ familyName: '手書き体', designer: '手書 太郎', license: 'ライセンス', vendorId: 'RZ' });
    const r = c.trialText('あ');
    expect(r.items.map((x) => x.kind)).toEqual(['char']); // 読み戻し (parse) に成功し、グリフが引ける
    expect(c.resolveFont().names.postScriptName).toBe('RhizochromaFont-Regular');
  });
});

describe('StudioController: 異体字の専用グリフ (フォーマット 1.4.0 の読み込み)', () => {
  it('vs:… のキャンバスを含むプロジェクトを読み込め、一覧では kind が variation になる。書き出しも壊れない', () => {
    const { c } = make();
    c.addGlyphs('辻');
    c.commitStroke(raw(), 360);
    const json = JSON.parse(c.projectJson(false)) as { canvases: Record<string, Record<string, unknown>> };
    json.canvases['vs:U+8FBB+U+E0101'] = { glyphName: 'uni8FBB_uE0101', unicode: null, label: '辻 VS18', advanceWidth: 1000, deletedAt: null, activeVariantId: 99, variants: [{ id: 99, name: '案1', strokes: [], deletedAt: null }] };
    expect(c.importProject(JSON.stringify(json)).ok).toBe(true);
    const entry = c.glyphEntries().find((g) => g.key === 'vs:U+8FBB+U+E0101');
    expect(entry).toMatchObject({ kind: 'variation', label: '辻 VS18', codePoint: null });
    expect(c.glyphEntries().find((g) => g.key === 'U+8FBB')!.kind).toBe('char');
    expect(c.exportOtf().buffer.byteLength).toBeGreaterThan(0);
  });
});

describe('StudioController: 異体字 (IVS / SVS)', () => {
  const draw = (c: StudioController, ch: string) => {
    c.addGlyphs(ch);
    c.commitStroke(raw(), 360);
  };

  it('addVariation: 選択子は VS 番号・VS17・U+E0101・0xE0101・選択子の文字そのもの、どれでも指定できる', () => {
    const forms = ['18', 'VS18', 'vs18', 'vs 18', ' VS18 ', 'U+E0101', 'u+e0101', '0xE0101', '\u{E0101}']; // U+E0101 = VS18 (VS17 = U+E0100)
    for (const f of forms) {
      const { c } = make();
      expect(c.addVariation('辻', f), f).toEqual({ ok: true, key: 'vs:U+8FBB+U+E0101', created: true });
    }
    const { c } = make();
    expect(c.addVariation('辻', '1')).toMatchObject({ ok: true, key: 'vs:U+8FBB+U+FE00' }); // VS1 = U+FE00 (SVS)
    expect(c.addVariation('辻', 'VS16')).toMatchObject({ ok: true, key: 'vs:U+8FBB+U+FE0F' });
    expect(c.addVariation('辻', '256')).toMatchObject({ ok: true, key: 'vs:U+8FBB+U+E01EF' });
    expect(c.addVariation('U+20BB7', 'U+FE01')).toMatchObject({ ok: true, key: 'vs:U+20BB7+U+FE01' }); // 基底もコードポイント表記
  });

  it('addVariation: 成功するとその専用グリフを開く。同じ組は exists で、既存を開く', () => {
    const { c } = make();
    expect(c.addVariation('辻', '18').ok).toBe(true);
    expect(c.currentKey).toBe('vs:U+8FBB+U+E0101');
    c.selectGlyph('.notdef');
    expect(c.addVariation('辻', 'U+E0101')).toEqual({ ok: false, reason: 'exists', key: 'vs:U+8FBB+U+E0101' });
    expect(c.currentKey).toBe('vs:U+8FBB+U+E0101');
  });

  it('addVariation: 不正な入力 (基底が 0・2 文字・無効、選択子が範囲外・選択子でない・文字として不正、基底が選択子)', () => {
    const { c } = make();
    expect(c.addVariation('', '18')).toEqual({ ok: false, reason: 'bad-base' });
    expect(c.addVariation('辻辻', '18')).toEqual({ ok: false, reason: 'bad-base' });
    expect(c.addVariation('U+D800', '18')).toEqual({ ok: false, reason: 'bad-base' });
    for (const sel of ['', '0', '257', '999', 'U+3042', 'あ', 'abc', 'U+E01F0', 'VS']) expect(c.addVariation('辻', sel), sel).toEqual({ ok: false, reason: 'bad-selector' });
    expect(c.addVariation('U+FE00', '1')).toEqual({ ok: false, reason: 'invalid' }); // 基底が選択子
    expect(c.variationEntries()).toEqual([]);
  });

  it('variationEntries: 基底・選択子の順に並び、SVS / IVS・画数を持つ。ゴミ箱のものは出ない', () => {
    const { c } = make();
    c.addVariation('辻', '17'); // U+E0100
    c.commitStroke(raw(), 360);
    c.addVariation('辻', '1'); // U+FE00
    c.addVariation('あ', '2'); // U+FE01
    expect(c.variationEntries().map((v) => [v.label, v.kind, v.selectorLabel, v.strokeCount])).toEqual([
      ['あ VS2', 'SVS', 'VS2 (U+FE01)', 0],
      ['辻 VS1', 'SVS', 'VS1 (U+FE00)', 0],
      ['辻 VS17', 'IVS', 'VS17 (U+E0100)', 1],
    ]);
  });

  it('removeVariation: ゴミ箱へ。一覧から消え、ゴミ箱に入る (描いた内容は残る)', () => {
    const { c } = make();
    c.addVariation('辻', '18');
    c.commitStroke(raw(), 360);
    expect(c.removeVariation(0x8fbb, 0xe0101)).toBe(true);
    expect(c.variationEntries()).toEqual([]);
    expect(c.trashedGlyphs().map((g) => g.key)).toContain('vs:U+8FBB+U+E0101');
    expect(c.trashedGlyphs().find((g) => g.key === 'vs:U+8FBB+U+E0101')!.strokeCount).toBe(1);
  });

  it('underlay: 異体字では基底文字を 1 スロット (横に縮めない) で返す。基底が未作成なら空。通常の文字は null', () => {
    const { c } = make();
    draw(c, '辻');
    c.addVariation('辻', '18');
    expect(c.underlay()!.map((u) => [u.slot, u.count, u.label, u.strokes.length])).toEqual([[0, 1, '辻', 1]]);
    c.addVariation('あ', '18'); // 基底の「あ」は未作成
    expect(c.underlay()!.map((u) => u.strokes.length)).toEqual([0]);
    c.selectGlyph('U+8FBB');
    expect(c.underlay()).toBeNull();
  });

  it('送り幅: 既定は基底文字の送り幅。suggestedAdvance は基底文字の送り幅 (未作成なら 1 em)', () => {
    const { c } = make();
    c.addGlyphs('辻');
    c.setAdvanceWidth(740);
    c.addVariation('辻', '18');
    expect(c.advanceWidth).toBe(740);
    expect(c.suggestedAdvance()).toBe(740);
    c.setAdvanceWidth(900);
    c.selectGlyph('U+8FBB');
    c.setAdvanceWidth(500); // 基底を変えると、目安 (基底の送り幅) も変わる
    c.selectGlyph('vs:U+8FBB+U+E0101');
    expect(c.suggestedAdvance()).toBe(500);
    c.addVariation('あ', '18');
    expect(c.suggestedAdvance()).toBe(1000);
  });
});

describe('StudioController: 異体字の書き出し (cmap Format 14)', () => {
  it('異体字を書き出し、試し打ちで「異体字」として解析される。件数が分かる。基底の文字が無ければ警告', () => {
    const { c } = make();
    c.addGlyphs('辻');
    c.commitStroke(raw(), 360);
    c.addVariation('辻', '18'); // U+E0101
    c.commitStroke(raw(), 360);
    c.addVariation('辻', '1'); // U+FE00
    c.commitStroke(raw(), 360);
    const out = c.exportOtf();
    expect(out.variationCount).toBe(2);
    expect(out.ligatureCount).toBe(0);
    expect(out.warnings).toEqual([]);
    const r = c.trialText('辻\u{E0101}辻\u{FE00}辻');
    expect(r.items.map((x) => [x.kind, x.glyphName])).toEqual([['variation', 'uni8FBB_uE0101'], ['variation', 'uni8FBB_uniFE00'], ['char', 'uni8FBB']]);
    // 試し打ちの入力に、コードポイント表記で選択子を打てる
    expect(c.trialText('辻U+E0101').items.map((x) => x.kind)).toEqual(['variation']);
    expect(c.trialText('辻 U+E0101').items.map((x) => x.kind)).toEqual(['char', 'notdef']); // 間の空白は 1 文字 (.notdef) なので、異体字にならない
  });

  it('基底の文字のグリフが無い異体字は、警告して (書き出しの件数には数える)、組は書き出す', () => {
    const { c } = make();
    c.addVariation('辻', '18');
    c.commitStroke(raw(), 360);
    const out = c.exportOtf();
    expect(out.variationCount).toBe(1);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toContain('基底の文字「辻」');
  });
});

describe('StudioController: GlyphEntry の mark / main (.glyph-char は 1 文字用)', () => {
  it('通常の文字・.notdef・異体字・合字・横長な文字・非 BMP', () => {
    const { c } = make();
    c.addGlyphs('あ﷽𠮷');
    c.addVariation('辻', '18');
    c.addLigature('より');
    const e = (key: string) => c.glyphEntries().find((g) => g.key === key)!;
    expect([e('U+3042').mark, e('U+3042').main]).toEqual(['あ', 'U+3042']);
    expect([e('U+FDFD').mark, e('U+FDFD').main]).toEqual(['﷽', 'U+FDFD']);
    expect([e('U+20BB7').mark, e('U+20BB7').main]).toEqual(['𠮷', 'U+20BB7']);
    expect([e('.notdef').mark, e('.notdef').main]).toEqual(['∅', '.notdef (未定義)']);
    expect([e('vs:U+8FBB+U+E0101').mark, e('vs:U+8FBB+U+E0101').main]).toEqual(['辻', '異体字 · VS18']); // 基底の 1 文字 + 選択子の番号
    expect([e('liga:U+3088+U+308A').mark, e('liga:U+3088+U+308A').main]).toEqual([null, '合字 · より']); // 複数文字は欄に入れない
    for (const g of c.glyphEntries()) if (g.mark !== null) expect(Array.from(g.mark), g.key).toHaveLength(1);
  });

  it('ゴミ箱の一覧 (trashedGlyphs) も同じ', () => {
    const { c } = make();
    c.addVariation('辻', '1');
    c.addLigature('より');
    c.trashGlyph('vs:U+8FBB+U+FE00');
    c.removeLigature([0x3088, 0x308a]);
    const t = Object.fromEntries(c.trashedGlyphs().map((g) => [g.key, g]));
    expect([t['vs:U+8FBB+U+FE00']!.mark, t['vs:U+8FBB+U+FE00']!.main]).toEqual(['辻', '異体字 · VS1']);
    expect(t['liga:U+3088+U+308A']!.mark).toBeNull();
  });
});

describe('StudioController: ゼロ幅の文字 (ZWJ) を含む合字', () => {
  const draw = (c: StudioController, ch: string) => {
    c.addGlyphs(ch);
    c.commitStroke(raw(), 360);
  };

  it('ZWJ を含む合字を追加でき (24 文字まで)、コードポイント表記でも入力できる', () => {
    const { c } = make();
    expect(c.addLigature('U+1F468 U+200D U+1F469')).toMatchObject({ ok: true, key: 'liga:U+1F468+U+200D+U+1F469' });
    expect(c.addLigature(`${'あ'.repeat(24)}`).ok).toBe(true);
    expect(c.addLigature(`${'い'.repeat(25)}`)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('下絵ガイド: ゼロ幅の文字はスロットを取らない (幅のある文字だけが等分に並ぶ)', () => {
    const { c } = make();
    draw(c, '👨');
    draw(c, '👩');
    c.addLigature('U+1F468 U+200D U+1F469');
    const u = c.underlay()!;
    expect(u.map((s) => [s.slot, s.count, s.label, s.strokes.length])).toEqual([[0, 2, '👨', 1], [1, 2, '👩', 1]]); // ZWJ の分のスロットが無い
    c.addLigature('U+200D U+200C'); // 全部ゼロ幅
    expect(c.underlay()).toEqual([]);
  });

  it('「構成文字の合計に合わせる」: ゼロ幅の文字は 0', () => {
    const { c } = make();
    c.addGlyphs('👨');
    c.setAdvanceWidth(800);
    c.addGlyphs('👩');
    c.setAdvanceWidth(700);
    c.addGlyphs('\u200D'); // 単体で追加すると送り幅は 0
    expect(c.advanceWidth).toBe(0);
    c.addLigature('U+1F468 U+200D U+1F469');
    expect(c.suggestedAdvance()).toBe(1500); // 800 + 0 + 700
    c.setAdvanceWidth(1500);
    c.selectGlyph('U+200D');
    c.setAdvanceWidth(300); // ZWJ に値を入れても、合字の目安は変わらない (ゼロ幅として扱う)
    c.selectGlyph('liga:U+1F468+U+200D+U+1F469');
    expect(c.suggestedAdvance()).toBe(1500);
  });

  it('一覧の mark / main: ゼロ幅の文字は ◌ と「(ゼロ幅)」', () => {
    const { c } = make();
    c.addGlyphs('\u200D');
    const e = c.glyphEntries().find((g) => g.key === 'U+200D')!;
    expect([e.mark, e.main, e.label]).toEqual(['◌', 'U+200D · ZWJ (ゼロ幅)', 'ZWJ']);
  });

  it('書き出し・試し打ち: ZWJ が 0 画のままでも合字が書き出され、試し打ちで合字として解析される', () => {
    const { c } = make();
    draw(c, '👨');
    draw(c, '👩');
    c.addLigature('U+1F468 U+200D U+1F469');
    c.commitStroke(raw(), 360);
    const out = c.exportOtf();
    expect(out.warnings).toEqual([]);
    expect(out.ligatureCount).toBe(1);
    expect(c.trialText('U+1F468 U+200D U+1F469').items.map((x) => x.kind)).toEqual(['ligature']);
  });
});

describe('StudioController: Undo/Redo 履歴の永続化 (再起動しても履歴で戻せる)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** 「あ」に 2 画描き、1 画目を平行移動する (履歴の先頭は「更新」。フォールバック Undo なら 2 画目が消えてしまう) */
  async function drawAndMove(ws: MemoryWorkspaceBackend) {
    const { c } = make({ workspace: ws });
    await c.init();
    c.addGlyphs('あ');
    const a = c.commitStroke(raw(8, 300), 360)!;
    c.commitStroke(raw(8, 600), 360);
    c.translateStroke(a.id, 50, 0);
    await c.flush();
    return { c, a, movedX: c.currentStrokes[0]!.rawPoints[0]!.x };
  }
  async function reopen(ws: MemoryWorkspaceBackend) {
    const { c } = make({ workspace: ws });
    await c.init();
    return c;
  }

  it('再起動後の Undo は、保存前の最後の操作 (平行移動) だけを取り消す。フォールバックのように最後の 1 画を消さない', async () => {
    const ws = new MemoryWorkspaceBackend();
    const { a, movedX } = await drawAndMove(ws);
    expect(ws.histories.has(1)).toBe(true);
    const c2 = await reopen(ws);
    expect(c2.canUndo).toBe(true);
    expect(c2.currentStrokes).toHaveLength(2);
    expect(c2.undo()).toBe(true);
    expect(c2.currentStrokes).toHaveLength(2); // 2 画目は残る
    expect(c2.currentStrokes[0]!.id).toBe(a.id);
    expect(c2.currentStrokes[0]!.rawPoints[0]!.x).toBe(movedX - 50);
  });

  it('Undo したあとで保存して再起動しても、Redo で戻せる', async () => {
    const ws = new MemoryWorkspaceBackend();
    const { c, movedX } = await drawAndMove(ws);
    expect(c.undo()).toBe(true);
    await c.flush();
    const c2 = await reopen(ws);
    expect(c2.canRedo).toBe(true);
    expect(c2.currentStrokes[0]!.rawPoints[0]!.x).toBe(movedX - 50);
    expect(c2.redo()).toBe(true);
    expect(c2.currentStrokes[0]!.rawPoints[0]!.x).toBe(movedX);
    expect(c2.canRedo).toBe(false);
  });

  it('保存した本文と食い違う履歴は使わない (本文だけが新しい・別の端末で書き換えた、など)。フォールバック Undo に戻る', async () => {
    const ws = new MemoryWorkspaceBackend();
    await drawAndMove(ws);
    ws.texts.set(1, ws.texts.get(1)! + '\n'); // 本文の内容 (文字列) が変わった
    const c2 = await reopen(ws);
    expect(c2.currentStrokes).toHaveLength(2);
    expect(c2.canUndo).toBe(true);
    expect(c2.undo()).toBe(true);
    expect(c2.currentStrokes).toHaveLength(1); // 履歴は無く、最後の 1 画が取り消された (従来のフォールバック)
  });

  it('壊れた履歴レコードがあっても、本文は普通に開ける', async () => {
    const ws = new MemoryWorkspaceBackend();
    await drawAndMove(ws);
    ws.histories.set(1, '{oops');
    const c2 = await reopen(ws);
    expect(c2.currentStrokes).toHaveLength(2);
    expect(c2.undo()).toBe(true);
    expect(c2.currentStrokes).toHaveLength(1);
  });

  it('履歴の読み込みが失敗しても (例外)、本文は開ける', async () => {
    const ws = new MemoryWorkspaceBackend();
    await drawAndMove(ws);
    class Broken extends MemoryWorkspaceBackend {
      override loadHistory(): Promise<string | null> {
        return Promise.reject(new Error('read error'));
      }
    }
    const broken = new Broken();
    broken.index = ws.index;
    ws.texts.forEach((t, id) => broken.texts.set(id, t));
    const c2 = await reopen(broken);
    expect(c2.currentStrokes).toHaveLength(2);
    expect(c2.saveState).toBe('saved');
  });

  it('履歴の保存だけが失敗しても、本文の保存は成功として扱う (保存状態は error にならない)', async () => {
    class NoHistory extends MemoryWorkspaceBackend {
      override saveHistory(): Promise<void> {
        return Promise.reject(new Error('quota'));
      }
    }
    const ws = new NoHistory();
    const { c } = make({ workspace: ws });
    await c.init();
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    await c.flush();
    expect(c.saveState).toBe('saved');
    expect(ws.texts.get(1)).toContain('"U+3042"');
    expect(ws.histories.size).toBe(0);
  });

  it('プロジェクトごとに別の履歴を持ち、切り替えて戻っても履歴で戻せる。プロジェクトを削除すると履歴も消える', async () => {
    const ws = new MemoryWorkspaceBackend();
    const { c, movedX } = await drawAndMove(ws);
    await c.createProject('下書き');
    c.addGlyphs('い');
    c.commitStroke(raw(), 360);
    await c.flush();
    expect(ws.histories.has(1)).toBe(true);
    expect(ws.histories.has(2)).toBe(true);
    expect(ws.histories.get(1)).not.toBe(ws.histories.get(2));
    await c.switchProject(1);
    expect(c.canUndo).toBe(true);
    expect(c.undo()).toBe(true);
    expect(c.currentStrokes).toHaveLength(2);
    expect(c.currentStrokes[0]!.rawPoints[0]!.x).toBe(movedX - 50);
    expect(await c.deleteProject(2)).toBe(true);
    expect(ws.histories.has(2)).toBe(false);
    expect(ws.histories.has(1)).toBe(true);
  });

  it('履歴が空になったら、古い履歴レコードは消す (読み込んだ直後の何も操作していない状態を、そのまま保存し直さない)', async () => {
    const ws = new MemoryWorkspaceBackend();
    const { c } = make({ workspace: ws });
    await c.init();
    c.addGlyphs('あ');
    await c.flush();
    expect(ws.histories.has(1)).toBe(false); // 文字を足しただけ (ストロークの操作なし)
    c.commitStroke(raw(), 360);
    await c.flush();
    expect(ws.histories.has(1)).toBe(true);
    c.trashGlyph('U+3042');
    c.purgeGlyph('U+3042'); // 完全削除した文字の履歴は、保存側で取り出さない
    await c.flush();
    expect(ws.histories.has(1)).toBe(false);
  });
});
