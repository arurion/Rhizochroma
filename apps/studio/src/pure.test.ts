import { makeStrokeOptions, type PathCommand } from '@rhizochroma/core';
import { activeStrokes, MemoryStorage, ProjectStore, createProject } from '@rhizochroma/format';
import { describe, expect, it } from 'vitest';
import { frameAt, planAnimation, prefixByFraction } from './anim';
import { guideShapes, xrayGeometry } from './guides';
import { TouchNavigator, type NavAction } from './gestures';
import { DEFAULT_PREFS, PREFS_KEY, loadPrefs, sanitizePrefs, savePrefs } from './prefs';
import { MAX_ZOOM, MIN_ZOOM, clampView, panBy, viewTransformCss, zoomAt } from './view';

function strokesWith(durations: number[], visible: boolean[] = []) {
  const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => 1 });
  const key = store.ensureGlyph(0x41);
  durations.forEach((d, i) => {
    const s = store.addStroke(key, {
      preset: 'Cobalt',
      options: makeStrokeOptions('Cobalt'),
      rawPoints: [0, 1, 2, 3, 4].map((k) => ({ x: 100 + k * 50, y: 300 + i * 50, t: (d * k) / 4 })),
    });
    if (visible[i] === false) store.setStrokeVisible(key, s.id, false);
  });
  return activeStrokes(store.getCanvas(key)!);
}

describe('view (パン・ズーム)', () => {
  it('ズームは MIN..MAX にクランプされ、不正な倍率は無視される', () => {
    const v = { zoom: 1, panX: 0, panY: 0 };
    const c = { x: 200, y: 200 };
    expect(zoomAt(v, 100, c, c, 400).zoom).toBe(MAX_ZOOM);
    expect(zoomAt(v, 0.001, c, c, 400).zoom).toBe(MIN_ZOOM);
    expect(zoomAt(v, NaN, c, c, 400)).toBe(v);
    expect(zoomAt(v, -2, c, c, 400)).toBe(v);
  });

  it('指の位置を固定したままズームする (その点の下にある紙の位置が動かない)', () => {
    const c = { x: 200, y: 200 };
    const size = 400;
    const screenOf = (v: { zoom: number; panX: number; panY: number }, p: { x: number; y: number }) => ({
      x: c.x + v.panX + v.zoom * (p.x - c.x),
      y: c.y + v.panY + v.zoom * (p.y - c.y),
    });
    const v0 = { zoom: 1.5, panX: 30, panY: -20 };
    const q = { x: 310, y: 120 };
    const content = { x: c.x + (q.x - c.x - v0.panX) / v0.zoom, y: c.y + (q.y - c.y - v0.panY) / v0.zoom };
    const v1 = zoomAt(v0, 1.8, q, c, size);
    const after = screenOf(v1, content);
    expect(after.x).toBeCloseTo(q.x, 6);
    expect(after.y).toBeCloseTo(q.y, 6);
  });

  it('パンは紙が画面外へ逃げない範囲 (拡大後の半径) に収まる', () => {
    const v = panBy({ zoom: 2, panX: 0, panY: 0 }, 99999, -99999, 400);
    expect(v.panX).toBe(400);
    expect(v.panY).toBe(-400);
    expect(clampView({ zoom: NaN, panX: NaN, panY: 0 }, 400).zoom).toBe(MIN_ZOOM);
    expect(viewTransformCss({ zoom: 2, panX: 5, panY: 6 })).toBe('translate(5px, 6px) scale(2)');
  });
});

describe('TouchNavigator (指のジェスチャ)', () => {
  const run = (nav: TouchNavigator, f: (n: TouchNavigator) => NavAction[]) => f(nav);

  it('スタイラス優先でない間、指 1 本の移動ではパンしない', () => {
    const nav = new TouchNavigator({ singlePan: () => false });
    nav.down(1, 100, 100, 0);
    expect(nav.move(1, 130, 100)).toEqual([]);
  });

  it('スタイラス優先のとき、指 1 本のドラッグはパンになる', () => {
    const nav = new TouchNavigator({ singlePan: () => true });
    nav.down(1, 100, 100, 0);
    expect(nav.move(1, 130, 90)).toEqual([{ kind: 'pan', dx: 30, dy: -10 }]);
  });

  it('2 本指のピンチ: 指の間隔の比がそのままズーム倍率、中点の移動がパン', () => {
    const nav = new TouchNavigator({ singlePan: () => false });
    nav.down(1, 100, 100, 0);
    nav.down(2, 200, 100, 10);
    const a = nav.move(2, 300, 100); // 間隔 100 → 200、中点 150 → 200
    expect(a).toEqual([
      { kind: 'zoom', factor: 2, cx: 150, cy: 100 },
      { kind: 'pan', dx: 50, dy: 0 },
    ]);
  });

  it('2 本指タップ: 素早く、ほぼ動かさずに離すと undo (1 回だけ)', () => {
    const nav = new TouchNavigator({ singlePan: () => true });
    nav.down(1, 100, 100, 0);
    nav.down(2, 200, 100, 20);
    expect(run(nav, (n) => n.up(1, 120))).toEqual([{ kind: 'undo' }]);
    expect(nav.up(2, 130)).toEqual([]); // 2 本目を離したときは再発火しない
  });

  it('時間がかかった・大きく動かした・3 本指のときは undo にならない', () => {
    const slow = new TouchNavigator({ singlePan: () => true });
    slow.down(1, 0, 0, 0);
    slow.down(2, 50, 0, 10);
    expect(slow.up(1, 900)).toEqual([]);

    const moved = new TouchNavigator({ singlePan: () => true });
    moved.down(1, 0, 0, 0);
    moved.down(2, 50, 0, 10);
    moved.move(2, 120, 0);
    expect(moved.up(1, 100)).toEqual([]);

    const three = new TouchNavigator({ singlePan: () => true });
    three.down(1, 0, 0, 0);
    three.down(2, 50, 0, 10);
    three.down(3, 90, 0, 20);
    expect(three.up(1, 60)).toEqual([]);
  });

  it('cancel / reset で状態が空になる。未知のポインタは無視する', () => {
    const nav = new TouchNavigator({ singlePan: () => true });
    nav.down(1, 0, 0, 0);
    nav.cancel(1);
    expect(nav.active).toBe(false);
    expect(nav.move(9, 1, 1)).toEqual([]);
    expect(nav.up(9, 5)).toEqual([]);
    nav.down(2, 0, 0, 0);
    nav.reset();
    expect(nav.pointerCount).toBe(0);
  });
});

describe('anim (書き順アニメーション)', () => {
  it('表示中のストロークだけを書き順に並べ、間に間隔を置く', () => {
    const plan = planAnimation(strokesWith([400, 600, 800], [true, false, true]));
    expect(plan.segments.map((s) => s.strokeId)).toEqual([1, 3]);
    expect(plan.segments[0]).toMatchObject({ start: 0, duration: 400 });
    expect(plan.segments[1]!.start).toBe(400 + 140);
    expect(plan.total).toBe(400 + 140 + 800);
  });

  it('極端に短い・長いストロークは 180〜1500ms に収め、speed 倍で速くなる', () => {
    const plan = planAnimation(strokesWith([10, 90000]));
    expect(plan.segments[0]!.duration).toBe(180);
    expect(plan.segments[1]!.duration).toBe(1500);
    expect(planAnimation(strokesWith([400]), 2).segments[0]!.duration).toBe(200);
    expect(planAnimation(strokesWith([400]), NaN).segments[0]!.duration).toBe(400);
  });

  it('frameAt: 経過時間から、描き終わった画・描いている画と進行度を返す', () => {
    const plan = planAnimation(strokesWith([400, 400]));
    expect(frameAt(plan, 0)).toEqual({ doneIds: [], partial: { strokeId: 1, fraction: 0 }, finished: false });
    expect(frameAt(plan, 200).partial).toEqual({ strokeId: 1, fraction: 0.5 });
    expect(frameAt(plan, 450).doneIds).toEqual([1]);
    expect(frameAt(plan, 450).partial).toBeNull(); // 間隔の間
    expect(frameAt(plan, 540 + 100).partial?.strokeId).toBe(2);
    const end = frameAt(plan, plan.total);
    expect(end.doneIds).toEqual([1, 2]);
    expect(end.finished).toBe(true);
    expect(planAnimation([]).total).toBe(0);
  });

  it('prefixByFraction: 時間の進行に応じた点列 (最低 1 点、1 で全部)', () => {
    const raw = [0, 1, 2, 3, 4].map((k) => ({ x: k, y: 0, t: k * 100 }));
    expect(prefixByFraction(raw, 0)).toEqual([raw[0]]);
    expect(prefixByFraction(raw, 0.5).map((p) => p.t)).toEqual([0, 100, 200]);
    expect(prefixByFraction(raw, 1)).toHaveLength(5);
    expect(prefixByFraction([], 0.5)).toEqual([]);
    expect(prefixByFraction([{ x: 1, y: 1, t: 5 }, { x: 2, y: 2, t: 5 }], 0.5)).toHaveLength(1); // 時間幅 0
  });
});

describe('guides / X-Ray', () => {
  it('ガイド: ベースラインは SPEC §4-3 の変換から y = ascender·1000/upm', () => {
    const flags = { em: true, face: true, baseline: true, center: true };
    const all = guideShapes(flags, { ascender: 800, unitsPerEm: 1000 });
    expect(all.map((g) => g.id)).toEqual(['em', 'face', 'baseline', 'center-x', 'center-y']);
    expect(all.find((g) => g.id === 'baseline')).toMatchObject({ y1: 800, y2: 800 });
    const upm2048 = guideShapes({ em: false, face: false, baseline: true, center: false }, { ascender: 1638, unitsPerEm: 2048 });
    expect((upm2048[0] as { y1: number }).y1).toBeCloseTo(799.8, 1);
    expect(guideShapes({ em: false, face: false, baseline: false, center: false }, { ascender: 800, unitsPerEm: 1000 })).toEqual([]);
  });

  it('X-Ray: アンカーとハンドル (制御点 → 所属アンカー) を取り出す', () => {
    const cmds: PathCommand[] = [
      { type: 'M', x: 0, y: 0 },
      { type: 'C', cp1x: 10, cp1y: 0, cp2x: 20, cp2y: 10, x: 30, y: 10 },
      { type: 'L', x: 40, y: 40 },
      { type: 'Z' },
    ];
    const g = xrayGeometry(cmds);
    expect(g.anchors).toEqual([{ x: 0, y: 0 }, { x: 30, y: 10 }, { x: 40, y: 40 }]);
    expect(g.handles).toEqual([
      { anchor: { x: 0, y: 0 }, control: { x: 10, y: 0 } },
      { anchor: { x: 30, y: 10 }, control: { x: 20, y: 10 } },
    ]);
    expect(xrayGeometry([])).toEqual({ anchors: [], handles: [] });
  });
});

describe('prefs', () => {
  it('不正な値は既定値に戻り、真偽値だけを受け取る', () => {
    expect(sanitizePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(sanitizePrefs({ glass: 'no', stylusOnly: true, nope: 1 })).toEqual({ ...DEFAULT_PREFS, stylusOnly: true });
  });

  it('editLoupe (形を整える中の拡大プレビュー): 既定はオン。保存された真偽値は保たれ、真偽値でない値は既定に戻る', () => {
    expect(DEFAULT_PREFS.editLoupe).toBe(true);
    expect(sanitizePrefs(null).editLoupe).toBe(true);
    expect(sanitizePrefs({}).editLoupe).toBe(true); // 以前のバージョンで保存した設定 (キーが無い) でもオン
    expect(sanitizePrefs({ editLoupe: false }).editLoupe).toBe(false);
    expect(sanitizePrefs({ editLoupe: true }).editLoupe).toBe(true);
    expect(sanitizePrefs({ editLoupe: 'off' }).editLoupe).toBe(true);
    expect(sanitizePrefs({ editLoupe: 0 }).editLoupe).toBe(true);
  });

  it('保存 → 読み込みで往復し、壊れた保存データでも既定値で起動する', () => {
    const s = new MemoryStorage();
    expect(savePrefs(s, { ...DEFAULT_PREFS, glass: false })).toBe(true);
    expect(loadPrefs(s).glass).toBe(false);
    s.setItem(PREFS_KEY, '{oops');
    expect(loadPrefs(s)).toEqual(DEFAULT_PREFS);
    expect(savePrefs({ getItem: () => null, setItem: () => { throw new Error('quota'); } }, DEFAULT_PREFS)).toBe(false);
  });
});

import { fitZoomFor, keepFramePosition, type FrameRect, type ViewState } from './view';

describe('view: 大きなグリフの紙 (横長) への対応', () => {
  it('MIN_ZOOM は横長の紙全体を収められる小ささ (送り幅 8000 の紙も、狭い画面に収まる)', () => {
    expect(MIN_ZOOM).toBeLessThanOrEqual(0.05);
    expect(fitZoomFor(360, 600, 320 * 8.5, 320 * 1.5)).toBeGreaterThanOrEqual(MIN_ZOOM);
  });

  it('fitZoomFor: 紙全体が収まる倍率。1 を超えない。ステージが不明なら 1', () => {
    expect(fitZoomFor(800, 600, 320, 320)).toBe(1); // 通常の紙は縮めない
    expect(fitZoomFor(800, 600, 2080, 480)).toBeCloseTo(776 / 2080, 9); // 横長: 幅で決まる
    expect(fitZoomFor(800, 600, 400, 1600)).toBeCloseTo(576 / 1600, 9); // 縦長: 高さで決まる
    expect(fitZoomFor(800, 600, 10_000_000, 480)).toBe(MIN_ZOOM); // 極端でも MIN_ZOOM 以上
    for (const bad of [0, -1, NaN]) expect(fitZoomFor(bad, 600, 2080, 480)).toBe(1);
    expect(fitZoomFor(800, 600, 0, 480)).toBe(1);
  });

  it('clampView / panBy: 縦横別の紙の大きさ ({ w, h }) で、パンの範囲を決める。数値 (正方形) も従来どおり', () => {
    const v = { zoom: 1, panX: 9999, panY: 9999 };
    expect(clampView(v, 400)).toEqual({ zoom: 1, panX: 200, panY: 200 });
    expect(clampView(v, { w: 2000, h: 400 })).toEqual({ zoom: 1, panX: 1000, panY: 200 });
    expect(clampView({ zoom: 0.5, panX: -9999, panY: -9999 }, { w: 2000, h: 400 })).toEqual({ zoom: 0.5, panX: -500, panY: -100 });
    expect(panBy({ zoom: 1, panX: 0, panY: 0 }, 5000, 5000, { w: 2000, h: 400 })).toEqual({ zoom: 1, panX: 1000, panY: 200 });
    expect(zoomAt({ zoom: 1, panX: 0, panY: 0 }, 0.001, { x: 0, y: 0 }, { x: 0, y: 0 }, { w: 2000, h: 400 }).zoom).toBe(MIN_ZOOM);
  });
});

describe('view: keepFramePosition (紙の範囲が変わっても、見ていた場所を保つ)', () => {
  /**
   * EM 座標 em が、ステージの中心からどれだけ離れて映るか [px]。紙は常にステージの中心に置かれ、
   * 紙の左上から (em − frame.x) · size / 1000 の位置にあり、紙の中心 (幅の半分) を基準に拡大縮小する。
   * (keepFramePosition の「frame の中心の差」という式とは別の形で書いた、画面位置の定義。)
   */
  const offsetFromCenter = (v: ViewState, size: number, f: FrameRect, em: { x: number; y: number }) => ({
    x: v.panX + v.zoom * ((em.x - f.x) * (size / 1000) - (f.w * (size / 1000)) / 2),
    y: v.panY + v.zoom * ((em.y - f.y) * (size / 1000) - (f.h * (size / 1000)) / 2),
  });
  const EM: FrameRect = { x: 0, y: 0, w: 1000, h: 1000 };
  const frames: FrameRect[] = [
    EM,
    { x: -250, y: -250, w: 1500, h: 1500 }, // 枠の外にも描く
    { x: -250, y: -250, w: 3500, h: 1500 }, // 送り幅 3000
    { x: -250, y: -250, w: 6500, h: 1500 }, // 送り幅 6000
    { x: -900, y: -40, w: 8400, h: 1200 }, // 左へはみ出した線
  ];
  const views: ViewState[] = [
    { zoom: 1, panX: 0, panY: 0 },
    { zoom: 0.25, panX: 33, panY: -12 },
    { zoom: 2.7, panX: -140, panY: 95 },
    { zoom: 8, panX: 600, panY: -600 },
  ];

  it('どの frame の組み合わせ・どの表示でも、任意の EM 座標が同じ画面位置に映り、倍率は変わらない', () => {
    const probes = [{ x: 0, y: 0 }, { x: 500, y: 500 }, { x: 123.4, y: 987.6 }, { x: 2750, y: -210 }];
    let n = 0;
    for (const prev of frames) {
      for (const next of frames) {
        for (const v of views) {
          const size = 320;
          const moved = keepFramePosition(v, size, prev, next);
          expect(moved.zoom).toBe(v.zoom);
          for (const em of probes) {
            const a = offsetFromCenter(v, size, prev, em);
            const b = offsetFromCenter(moved, size, next, em);
            expect(b.x).toBeCloseTo(a.x, 6);
            expect(b.y).toBeCloseTo(a.y, 6);
            n++;
          }
        }
      }
    }
    expect(n).toBe(frames.length * frames.length * views.length * probes.length);
  });

  it('frame が変わらなければ何も動かない。入力は変更しない', () => {
    const v = { zoom: 2, panX: 10, panY: -20 };
    expect(keepFramePosition(v, 320, EM, { ...EM })).toEqual(v);
    const f = { ...frames[3]! };
    keepFramePosition(v, 320, EM, f);
    expect(v).toEqual({ zoom: 2, panX: 10, panY: -20 });
    expect(f).toEqual(frames[3]);
  });

  it('送り幅 1000 → 6000 (frame の中心 500 → 3000): 画面中央の EM (500, 500) は中央に留まり、紙の中心が (3000 − 500) · k だけ右へ動く', () => {
    const size = 320;
    const v: ViewState = { zoom: 1, panX: 0, panY: 0 };
    const next = keepFramePosition(v, size, EM, frames[3]!);
    expect(next.panX).toBeCloseTo((3000 - 500) * (size / 1000), 9); // 800 px
    expect(next.panY).toBe(0); // 縦の中心は動かない
    expect(offsetFromCenter(next, size, frames[3]!, { x: 500, y: 500 })).toEqual({ x: 0, y: 0 });
    // 拡大中は、拡大した分だけ大きくずらす
    expect(keepFramePosition({ zoom: 3, panX: 0, panY: 0 }, size, EM, frames[3]!).panX).toBeCloseTo(3 * 800, 9);
  });

  it('クランプはしない (呼び出し側で clampView する)。clampView すれば、紙が画面から逃げない範囲に収まる', () => {
    // すでに右へ大きくパンしている (5000px) ところへ、補正 (8 · 0.32 · 2500 = 6400px) が加わる
    const v = keepFramePosition({ zoom: 8, panX: 5000, panY: 0 }, 320, EM, frames[3]!);
    expect(v.panX).toBeCloseTo(11400, 6);
    expect(v.panX).toBeGreaterThan(8 * (2080 / 2)); // 補正だけでは範囲外になりうる (紙の半径 8320px)
    expect(clampView(v, { w: 2080, h: 480 }).panX).toBe(8 * (2080 / 2));
  });
});
