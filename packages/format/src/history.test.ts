import { describe, expect, it } from 'vitest';
import { DEFAULT_HISTORY_LIMITS, HISTORY_RECORD_VERSION, parseHistory, serializeHistory, textHash, type HistoryEntry } from './history';
import { createProject, type Project } from './schema';
import { parseProject, serializeProject } from './serializer';
import { ProjectStore } from './store';
import { rng, strokeInput, walk } from './testUtil';

function newStore(maxHistory?: number) {
  let t = 1_700_000_000_000;
  const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), {
    now: () => (t += 1000),
    ...(maxHistory === undefined ? {} : { maxHistory }),
  });
  return { store, key: store.ensureGlyph(0x3042) };
}

/** あらゆる種類の操作 (追加・平行移動の更新・並べ替え・表示切替・削除) を行い、2 回 Undo した状態にする */
function busyStore() {
  const { store, key } = newStore();
  const rand = rng(77);
  for (let i = 0; i < 4; i++) store.addStroke(key, strokeInput(rand));
  const ids = store.project.canvases[key]!.variants[0]!.strokes.map((s) => s.id);
  store.updateStroke(key, ids[1]!, { rawPoints: walk(rand, 9) });
  store.moveStroke(key, ids[0]!, 2);
  store.setStrokeVisible(key, ids[2]!, false);
  store.deleteStroke(key, ids[3]!);
  store.undo(key);
  store.undo(key);
  return { store, key };
}

/** 保存して読み直す (本文は JSON を経由する。実際のアプリと同じ) */
function reload(store: ProjectStore, limits = DEFAULT_HISTORY_LIMITS) {
  const text = serializeProject(store.project);
  const hist = serializeHistory(store.exportHistory(), text, limits);
  const parsed = parseProject(text);
  if (!parsed.ok) throw new Error('unreachable');
  const entries = hist === null ? null : parseHistory(hist, text, parsed.value);
  const restored = new ProjectStore(parsed.value);
  if (entries) restored.importHistory(entries);
  return { text, hist, parsed: parsed.value, entries, restored };
}

const canvases = (s: ProjectStore) => JSON.stringify(s.project.canvases);

describe('textHash', () => {
  it('同じ文字列は同じ値、1 文字違えば別の値、長さも反映される', () => {
    expect(textHash('abc')).toBe(textHash('abc'));
    expect(textHash('abc')).not.toBe(textHash('abd'));
    expect(textHash('')).not.toBe(textHash(' '));
    expect(textHash('あ𠮷')).toBe(textHash('あ𠮷'));
    expect(textHash('ab')).not.toBe(textHash('ba'));
  });
});

describe('履歴の保存と復元', () => {
  it('復元後の Undo / Redo が、保存前のストアと 1 手ずつ完全に一致する (Redo の履歴も戻る)', () => {
    const { store, key } = busyStore();
    const { restored, entries } = reload(store);
    expect(entries).not.toBeNull();
    expect(restored.canUndo(key)).toBe(true);
    expect(restored.canRedo(key)).toBe(true);
    expect(canvases(restored)).toBe(canvases(store));

    // まず Redo を 2 回 (保存前に Undo した 2 手が、再読み込み後も Redo で戻る)
    for (let i = 0; i < 2; i++) {
      expect(restored.redo(key)).toBe(true);
      expect(store.redo(key)).toBe(true);
      expect(canvases(restored)).toBe(canvases(store));
    }
    expect(restored.canRedo(key)).toBe(false);
    // 続けて、履歴にある操作 (更新・並べ替え・表示切替・追加) を全部 Undo して、同じ形に戻ること
    let steps = 0;
    while (store.canUndo(key)) {
      expect(restored.canUndo(key)).toBe(true);
      expect(restored.undo(key)).toBe(store.undo(key));
      expect(canvases(restored)).toBe(canvases(store));
      steps++;
    }
    expect(steps).toBeGreaterThanOrEqual(8);
    expect(restored.canUndo(key)).toBe(false);
  });

  it('履歴が無い (フォールバック Undo だけ) ときとは違い、更新の Undo が「その更新」だけを取り消す', () => {
    const { store, key } = newStore();
    const rand = rng(5);
    const a = store.addStroke(key, strokeInput(rand));
    const original = JSON.stringify(a.rawPoints);
    store.updateStroke(key, a.id, { rawPoints: walk(rand, 10) });
    const { restored } = reload(store);
    expect(restored.undo(key)).toBe(true);
    const after = restored.project.canvases[key]!.variants[0]!.strokes;
    expect(after).toHaveLength(1); // フォールバック Undo ならここで 0 画になる
    expect(JSON.stringify(after[0]!.rawPoints)).toBe(original);
  });

  it('本文が 1 文字でも違うと履歴は使わない (ハッシュの不一致)', () => {
    const { store } = busyStore();
    const { hist, parsed, text } = reload(store);
    expect(hist).not.toBeNull();
    expect(parseHistory(hist!, text, parsed)).not.toBeNull();
    expect(parseHistory(hist!, text + ' ', parsed)).toBeNull();
    expect(parseHistory(hist!, text.replace('Untitled Font', 'Untitled Fonu'), parsed)).toBeNull();
  });

  it('履歴が空なら保存するものが無く (null)、すべて取り消してやり直しも無い文字は含めない', () => {
    const { store } = newStore();
    expect(serializeHistory(store.exportHistory(), serializeProject(store.project))).toBeNull();
    const { key } = { key: store.ensureGlyph(0x3044) };
    store.addStroke(key, strokeInput(rng(1)));
    store.undo(key);
    store.redo(key);
    store.undo(key);
    store.redo(key);
    expect(store.exportHistory().map((e) => e.key)).toEqual([key]);
  });

  it('完全に削除した文字・案の履歴は取り出さない (保存側で不整合を作らない)', () => {
    const { store, key } = newStore();
    const k2 = store.ensureGlyph(0x3044);
    store.addStroke(key, strokeInput(rng(2)));
    store.addStroke(k2, strokeInput(rng(3)));
    expect(store.exportHistory().map((e) => e.key).sort()).toEqual([key, k2].sort());
    expect(store.softDeleteGlyph(k2)).toBe(true);
    expect(store.purgeGlyph(k2)).toBe(true);
    expect(store.exportHistory().map((e) => e.key)).toEqual([key]);
    const { entries } = reload(store);
    expect(entries).not.toBeNull(); // 取り出した履歴は、そのまま検証を通る
  });

  it('完全に削除した案の履歴も取り出さない (store が削除時に履歴を消すので、保存する履歴に残骸が混ざらない)', () => {
    const { store, key } = newStore();
    store.addStroke(key, strokeInput(rng(4)));
    const first = store.getCanvas(key)!.activeVariantId;
    const v = store.createVariant(key); // 新しい案は作った時点で採用される
    store.addStroke(key, strokeInput(rng(6)));
    expect(store.exportHistory().map((e) => e.vid).sort()).toEqual([first, v.id].sort());
    expect(store.setActiveVariant(key, first)).toBe(true);
    expect(store.softDeleteVariant(key, v.id)).toBe(true);
    expect(store.purgeVariant(key, v.id)).toBe(true);
    expect(store.exportHistory().map((e) => e.vid)).toEqual([first]);
    expect(reload(store).entries).not.toBeNull();
  });

  it('importHistory は、このプロジェクトに無い文字・案を指す履歴を取り込まない (防御)', () => {
    const a = newStore();
    a.store.addStroke(a.key, strokeInput(rng(9)));
    const entries = a.store.exportHistory();
    const other = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' })); // 「あ」を持たない
    other.importHistory(entries);
    expect(other.exportHistory()).toEqual([]);
    const bad: HistoryEntry[] = entries.map((e) => ({ ...e, vid: 999 }));
    a.store.importHistory(bad);
    expect(a.store.exportHistory()).toEqual([]);
  });

  it('importHistory は通知せず、各スタックを maxHistory 件に収め、以前の履歴を置き換える', () => {
    const { store, key } = newStore();
    const rand = rng(8);
    for (let i = 0; i < 6; i++) store.addStroke(key, strokeInput(rand));
    const { parsed, entries } = reload(store);
    const small = new ProjectStore(parsed, { maxHistory: 3 });
    let notified = 0;
    small.subscribe(() => notified++);
    small.importHistory(entries!);
    expect(notified).toBe(0);
    expect(small.exportHistory()[0]!.undo).toHaveLength(3);
    small.importHistory([]);
    expect(small.exportHistory()).toEqual([]);
  });
});

describe('履歴の検証 (壊れた・不正なデータは丸ごと捨てる)', () => {
  function base() {
    const { store, key } = busyStore();
    const text = serializeProject(store.project);
    const parsed = parseProject(text);
    if (!parsed.ok) throw new Error('unreachable');
    const record = JSON.parse(serializeHistory(store.exportHistory(), text)!) as { version: number; projectHash: string; entries: HistoryEntry[] };
    const read = (r: unknown) => parseHistory(JSON.stringify(r), text, parsed.value);
    return { record, read, key, project: parsed.value as Project };
  }

  it('正しい記録は読める (版と構造が揃っている)', () => {
    const { record, read } = base();
    expect(record.version).toBe(HISTORY_RECORD_VERSION);
    expect(read(record)).not.toBeNull();
  });

  it('JSON でない・版が違う・形が違う記録は読まない', () => {
    const { record, read, project } = base();
    expect(parseHistory('{oops', 'x', project)).toBeNull();
    expect(read({ ...record, version: 2 })).toBeNull();
    expect(read({ ...record, entries: 'no' })).toBeNull();
    expect(read([])).toBeNull();
    expect(read(null)).toBeNull();
  });

  it('プロジェクトに無い文字・案を指す記録は読まない', () => {
    const { record, read } = base();
    const clone = () => JSON.parse(JSON.stringify(record)) as typeof record;
    const a = clone();
    a.entries[0]!.key = 'U+9999';
    expect(read(a)).toBeNull();
    const b = clone();
    b.entries[0]!.vid = 999;
    expect(read(b)).toBeNull();
    const c = clone();
    c.entries.push(c.entries[0]!);
    expect(read(c)).toBeNull(); // 同じ (文字, 案) の重複
  });

  it('動作の中身が不正なら (種類・位置・ストローク・座標の欠落など) 丸ごと捨てる', () => {
    const { record, read } = base();
    const mutate = (fn: (e: Record<string, unknown>[]) => void) => {
      const r = JSON.parse(JSON.stringify(record)) as typeof record;
      // Undo と Redo の両方の動作を対象にする (busyStore は最後に 2 手 Undo しているので、削除と表示切替は Redo 側)
      fn([...r.entries[0]!.undo, ...r.entries[0]!.redo] as unknown as Record<string, unknown>[]);
      return read(r);
    };
    const find = (u: Record<string, unknown>[], kind: string) => u.find((a) => a.kind === kind)!;
    expect(mutate((u) => (u[0]!.kind = 'explode'))).toBeNull();
    expect(mutate((u) => (u[0]!.key = 'U+3044'))).toBeNull(); // entry と食い違う
    expect(mutate((u) => (u[0]!.vid = 7))).toBeNull();
    expect(mutate((u) => (find(u, 'add').index = -1))).toBeNull();
    expect(mutate((u) => (find(u, 'add').index = 1.5))).toBeNull();
    expect(mutate((u) => delete (find(u, 'add') as { stroke?: unknown }).stroke)).toBeNull();
    expect(mutate((u) => ((find(u, 'add').stroke as { rawPoints: unknown }).rawPoints = [{ x: 'a' }]))).toBeNull();
    expect(mutate((u) => ((find(u, 'add').stroke as { options: unknown }).options = { model: 'Nope' }))).toBeNull();
    expect(mutate((u) => (find(u, 'update').id = 0))).toBeNull();
    expect(mutate((u) => ((find(u, 'update').before as { cachedOutline: unknown }).cachedOutline = [{ type: 'Q' }]))).toBeNull();
    expect(mutate((u) => ((find(u, 'update').after as { rawPoints: unknown }).rawPoints = 'x'))).toBeNull();
    expect(mutate((u) => (find(u, 'move').to = -2))).toBeNull();
    expect(mutate((u) => (find(u, 'visible').before = 'yes'))).toBeNull();
    // 壊していない場合は読める (上の失敗が、変異のせいであることの確認)
    expect(mutate(() => undefined)).not.toBeNull();
  });
});

describe('サイズの上限 (最近触った文字から、新しい操作から順に詰める)', () => {
  function manyStrokes(n: number) {
    const { store, key } = newStore();
    const rand = rng(21);
    for (let i = 0; i < n; i++) store.addStroke(key, strokeInput(rand, 'Velvet', 20));
    return { store, key };
  }
  const readBack = (text: string, hist: string) => {
    const parsed = parseProject(text);
    if (!parsed.ok) throw new Error('unreachable');
    return parseHistory(hist, text, parsed.value);
  };

  it('exportHistory は「最後に触った順」(古い→新しい)。Undo / Redo で触れたものも末尾へ移り、復元後も順を保つ', () => {
    const { store, key: a } = newStore();
    const b = store.ensureGlyph(0x3044);
    const c = store.ensureGlyph(0x3046);
    store.addStroke(a, strokeInput(rng(1)));
    store.addStroke(b, strokeInput(rng(2)));
    store.addStroke(c, strokeInput(rng(3)));
    expect(store.exportHistory().map((e) => e.key)).toEqual([a, b, c]);
    store.undo(a); // a を触った
    expect(store.exportHistory().map((e) => e.key)).toEqual([b, c, a]);
    expect(store.canUndo(b)).toBe(true); // 参照 (canUndo) だけでは順は変わらない
    expect(store.exportHistory().map((e) => e.key)).toEqual([b, c, a]);
    const { restored } = reload(store);
    expect(restored.exportHistory().map((e) => e.key)).toEqual([b, c, a]);
  });

  it('1 件あたりの上限 (perStack) を超えた古い操作は保存しない。復元後も、履歴が尽きたあとはフォールバック Undo で戻せる', () => {
    const { store, key } = manyStrokes(12);
    const { restored } = reload(store, { perStack: 5, maxChars: 10_000_000 });
    expect(restored.exportHistory()[0]!.undo).toHaveLength(5);
    for (let i = 0; i < 12; i++) expect(restored.undo(key)).toBe(true);
    expect(restored.canUndo(key)).toBe(false);
  });

  it('予算に収まらないときは、1 つの (文字, 案) の中では新しい操作から連続した範囲だけを残す', () => {
    const { store } = manyStrokes(40);
    const text = serializeProject(store.project);
    const entries = store.exportHistory();
    const big = serializeHistory(entries, text, { perStack: 40, maxChars: 10_000_000 })!;
    const limit = Math.floor(big.length / 3);
    const small = serializeHistory(entries, text, { perStack: 40, maxChars: limit })!;
    expect(small.length).toBeLessThanOrEqual(limit);
    const kept = readBack(text, small)![0]!;
    expect(kept.undo.length).toBeGreaterThanOrEqual(10);
    expect(kept.undo.length).toBeLessThan(40);
    expect(kept.undo).toEqual(entries[0]!.undo.slice(-kept.undo.length)); // 直近の側が、順序を保って残る
  });

  it('多数の文字で予算を超えても、全部は捨てない: 最近触った文字の履歴が残り、古い文字から落ちる', () => {
    const { store } = newStore();
    const rand = rng(31);
    const keys: string[] = [];
    for (let g = 0; g < 30; g++) {
      const k = store.ensureGlyph(0x3041 + g);
      keys.push(k);
      for (let i = 0; i < 3; i++) store.addStroke(k, strokeInput(rand, 'Velvet', 20));
    }
    const text = serializeProject(store.project);
    const entries = store.exportHistory();
    const full = serializeHistory(entries, text, { perStack: 100, maxChars: 100_000_000 })!;
    const budget = Math.floor(full.length / 4);
    const hist = serializeHistory(entries, text, { perStack: 100, maxChars: budget })!;
    expect(hist).not.toBeNull();
    expect(hist.length).toBeLessThanOrEqual(budget);
    const kept = readBack(text, hist)!;
    expect(kept.length).toBeGreaterThanOrEqual(5);
    expect(kept.length).toBeLessThan(30);
    // 残るのは最近触った側が中心で、順序は保たれる (操作の大きさによっては、入らなかった文字を飛ばして、より古い小さな文字が残ることはある)
    const idx = kept.map((e) => keys.indexOf(e.key));
    expect(idx.every((v, i) => v >= 0 && (i === 0 || v > idx[i - 1]!))).toBe(true);
    expect(idx[idx.length - 1]).toBe(keys.length - 1); // 最新の文字は必ず残る
    expect(kept[kept.length - 1]!.undo).toHaveLength(3); // 最新の文字は丸ごと残る
    expect(idx[0]!).toBeGreaterThanOrEqual(10); // 古い側 (先頭の文字) から落ちる
    expect(kept.filter((e) => keys.indexOf(e.key) >= 20).length).toBeGreaterThanOrEqual(kept.length / 2); // 新しい 3 分の 1 が過半
  });

  it('1 つの操作すら予算に入らないときは null。入らない大きな新しい操作の下の古い文字は、入るなら残す', () => {
    const { store, key } = manyStrokes(3);
    const text = serializeProject(store.project);
    expect(serializeHistory(store.exportHistory(), text, { perStack: 10, maxChars: 50 })).toBeNull();
    expect(serializeHistory([], text)).toBeNull();
    // 小さな文字 (a) の上に、大きな操作だけを持つ文字 (b) があるとき、b が入らなくても a は残る
    const big = store.exportHistory()[0]!;
    const small: HistoryEntry = { key: 'U+0041', vid: 2, undo: [{ kind: 'move', key: 'U+0041', vid: 2, id: 1, from: 0, to: 1 }], redo: [] };
    const huge: HistoryEntry = { ...big, key: key };
    const onlySmallFits = serializeHistory([small, huge], text, { perStack: 10, maxChars: 400 })!;
    expect(onlySmallFits).not.toBeNull();
    expect((JSON.parse(onlySmallFits) as { entries: { key: string }[] }).entries.map((e) => e.key)).toEqual(['U+0041']);
  });

  it('処理量は上限程度: 巨大な履歴 (数百万文字) でも、予算が小さければ全体を直列化せずに終わる', () => {
    const { store } = newStore();
    const rand = rng(41);
    for (let g = 0; g < 40; g++) {
      const k = store.ensureGlyph(0x3041 + g);
      for (let i = 0; i < 10; i++) store.addStroke(k, strokeInput(rand, 'Velvet', 60));
    }
    const text = serializeProject(store.project);
    const entries = store.exportHistory();
    const t0 = performance.now();
    const hist = serializeHistory(entries, text, { perStack: 100, maxChars: 200_000 })!;
    const ms = performance.now() - t0;
    expect(hist.length).toBeLessThanOrEqual(200_000);
    expect(ms).toBeLessThan(500);
  });

  it('既定の上限は妥当な範囲 (100 件 / 約 2MB)', () => {
    expect(DEFAULT_HISTORY_LIMITS).toEqual({ perStack: 100, maxChars: 2_000_000 });
  });
});
