import { isClosedOutline, type RawPoint } from '@rhizochroma/core';
import { describe, expect, it } from 'vitest';
import { createProject, activeStrokes } from './schema';
import { parseProject, serializeProject } from './serializer';
import { ProjectStore } from './store';
import { optionsFor, rng, strokeInput } from './testUtil';

function newStore() {
  let t = 1_700_000_000_000;
  const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => (t += 1000) });
  return { store, key: store.ensureGlyph(0x3042) };
}
const stroke = (s: ProjectStore, key: string, id: number) => activeStrokes(s.getCanvas(key)!).find((x) => x.id === id)!;
const edited = (pts: readonly RawPoint[]): RawPoint[] => pts.map((p, i) => ({ ...p, x: p.x + 10, w: 5 + i * 0.5 }));

describe('RawPoint.w (固定された線幅) の保存', () => {
  it('serialize → parse の往復で w が保たれる。w の無い点には付かない', () => {
    const { store, key } = newStore();
    const s = store.addStroke(key, strokeInput(rng(7)));
    store.updateStroke(key, s.id, { rawPoints: edited(s.rawPoints).map((p, i) => (i === 0 ? { x: p.x, y: p.y, t: p.t } : p)) });
    const back = parseProject(serializeProject(store.project));
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    const pts = activeStrokes(back.value.canvases[key]!)[0]!.rawPoints;
    expect('w' in pts[0]!).toBe(false);
    expect(pts[1]!.w).toBe(5.5);
  });

  it('w が数値でないデータは拒否する (エラーに w が出る)', () => {
    const { store, key } = newStore();
    store.addStroke(key, strokeInput(rng(8)));
    const json = JSON.parse(serializeProject(store.project)) as { canvases: Record<string, { variants: { strokes: { rawPoints: Record<string, unknown>[] }[] }[] }> };
    json.canvases[key]!.variants[0]!.strokes[0]!.rawPoints[2]!.w = 'thick';
    const r = parseProject(JSON.stringify(json));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toContain('w');
  });
});

describe('updateStroke({ rawPoints }) と履歴', () => {
  it('rawPoints を差し替えて輪郭を再構築し (閉パス)、Undo / Redo で戻る。ID・書き順は不変', () => {
    const { store, key } = newStore();
    const rand = rng(11);
    const a = store.addStroke(key, strokeInput(rand));
    const b = store.addStroke(key, strokeInput(rand));
    const beforePts = JSON.parse(JSON.stringify(stroke(store, key, a.id).rawPoints)) as RawPoint[];
    const beforeOutline = JSON.parse(JSON.stringify(stroke(store, key, a.id).cachedOutline));
    const next = edited(a.rawPoints);
    expect(store.updateStroke(key, a.id, { rawPoints: next })).toBe(true);
    const after = stroke(store, key, a.id);
    expect(after.rawPoints).toEqual(next);
    expect(isClosedOutline(after.cachedOutline!)).toBe(true);
    expect(after.cachedOutline).not.toEqual(beforeOutline);
    expect(activeStrokes(store.getCanvas(key)!).map((s) => s.id)).toEqual([a.id, b.id]);
    const afterJson = JSON.parse(JSON.stringify(after.rawPoints)) as RawPoint[];

    expect(store.undo(key)).toBe(true);
    expect(stroke(store, key, a.id).rawPoints).toEqual(beforePts);
    expect(stroke(store, key, a.id).cachedOutline).toEqual(beforeOutline);
    expect(store.redo(key)).toBe(true);
    expect(stroke(store, key, a.id).rawPoints).toEqual(afterJson);
  });

  it('渡した配列は複製して持つ (あとで呼び出し側が書き換えても影響しない)', () => {
    const { store, key } = newStore();
    const a = store.addStroke(key, strokeInput(rng(13)));
    const next = edited(a.rawPoints);
    store.updateStroke(key, a.id, { rawPoints: next });
    next[0]!.x = -999;
    expect(stroke(store, key, a.id).rawPoints[0]!.x).not.toBe(-999);
  });

  it('rawPoints を渡さない更新 (options だけ) では rawPoints はそのまま。Undo も options だけ戻す', () => {
    const { store, key } = newStore();
    const a = store.addStroke(key, strokeInput(rng(17)));
    const pts = stroke(store, key, a.id).rawPoints;
    store.updateStroke(key, a.id, { options: optionsFor('Cobalt', 9) });
    expect(stroke(store, key, a.id).rawPoints).toBe(pts);
    store.undo(key);
    expect(stroke(store, key, a.id).rawPoints).toBe(pts);
  });
});
