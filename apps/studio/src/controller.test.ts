import { DYNAMICS_RANGES } from '@rhizochroma/core';
import { MemoryBackend, MemoryStorage, PRESET_STORAGE_KEY, loadPresetLibrary } from '@rhizochroma/format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudioController } from './controller';

const raw = (n = 8, y = 300) => Array.from({ length: n }, (_, i) => ({ x: 100 + i * 40, y, t: i * 12, p: 0.5 }));

function make(opts: { backend?: MemoryBackend } = {}) {
  const presetStorage = new MemoryStorage();
  const prefsStorage = new MemoryStorage();
  let t = 1_700_000_000_000;
  const c = new StudioController({
    presetStorage,
    prefsStorage,
    now: () => (t += 1000),
    ...(opts.backend ? { backend: opts.backend, autosaveMs: 100 } : {}),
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

describe('StudioController: 自動保存', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('変更後に debounce して保存し、状態 pending → saved を通知する。保存内容から復元できる', async () => {
    const backend = new MemoryBackend();
    const { c } = make({ backend });
    const states: string[] = [];
    c.subscribe((r) => r === 'save' && states.push(c.saveState));
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    expect(c.saveState).toBe('pending');
    await vi.advanceTimersByTimeAsync(500);
    expect(backend.saves).toBe(1);
    expect(c.saveState).toBe('saved');
    expect(c.savedAt).not.toBeNull();
    expect(states).toEqual(['saving', 'saved']);

    const { c: c2 } = make();
    expect(c2.restore(backend.text!)).toBe(true);
    expect(c2.currentKey).toBe('U+3042');
    expect(c2.currentStrokes).toHaveLength(1);
    expect(c2.restore('garbage')).toBe(false);
  });

  it('保存の失敗は error 状態になり、例外でアプリを止めない', async () => {
    const failing = { load: () => Promise.resolve(null), save: () => Promise.reject(new Error('disk full')) };
    const c = new StudioController({ presetStorage: new MemoryStorage(), prefsStorage: new MemoryStorage(), backend: failing, autosaveMs: 50 });
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    await vi.advanceTimersByTimeAsync(300);
    expect(c.saveState).toBe('error');
  });

  it('flush で即時保存する (ページ離脱時用)', async () => {
    const backend = new MemoryBackend();
    const { c } = make({ backend });
    c.addGlyphs('あ');
    c.commitStroke(raw(), 360);
    await c.flush();
    expect(backend.saves).toBe(1);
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
