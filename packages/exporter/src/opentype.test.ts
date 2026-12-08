import { describe, expect, it } from 'vitest';
import { ProjectStore, createProject, parseProject, serializeProject, type Project } from '@rhizochroma/format';
import { buildFont, buildFontBuffer, defaultNotdefPath, emToFont, metricsOf, parseFontBuffer } from './opentype';
import { cmapSubtables, horizontalStroke, projectWith, readFormat12 } from './testUtil';

/** 輪郭は許容誤差 0.8 EM でフィッティングされ、座標は整数に丸められるため、幾何の比較は ±1.5 で行う。 */
const near = (actual: number, expected: number, tol = 1.5) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);

const CPS = [0x3042, 0x20bb7, 0x1f600, 0x10ffff, 0xffff, 0x10000];

function signedArea(cmds: { type: string; x?: number; y?: number }[]): number {
  let a = 0;
  let pts: { x: number; y: number }[] = [];
  const flush = () => {
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const q = pts[(i + 1) % pts.length]!;
      a += p.x * q.y - q.x * p.y;
    }
    pts = [];
  };
  for (const c of cmds) {
    if (c.type === 'M') (flush(), pts.push({ x: c.x!, y: c.y! }));
    else if (c.type === 'L' || c.type === 'C') pts.push({ x: c.x!, y: c.y! });
  }
  flush();
  return a / 2;
}

describe('opentype: 座標変換', () => {
  it('SPEC §4-3: x_font = x·upm/1000, y_font = ascender − y·upm/1000', () => {
    const m = { unitsPerEm: 1000, ascender: 800, descender: -200 };
    expect(emToFont(0, 0, m)).toEqual({ x: 0, y: 800 });
    expect(emToFont(1000, 1000, m)).toEqual({ x: 1000, y: -200 }); // 底辺 = descender
    expect(emToFont(500, 800, m)).toEqual({ x: 500, y: 0 }); // y=800 がベースライン
    const m2 = { unitsPerEm: 2048, ascender: 1638, descender: -410 };
    expect(emToFont(1000, 0, m2)).toEqual({ x: 2048, y: 1638 });
  });

  it('metricsOf: unitsPerEm は 16..16384 の整数に丸める', () => {
    const p = projectWith([0x41]);
    expect(metricsOf({ ...p, metadata: { ...p.metadata, unitsPerEm: 1.4 } }).unitsPerEm).toBe(16);
    expect(metricsOf({ ...p, metadata: { ...p.metadata, unitsPerEm: 99999 } }).unitsPerEm).toBe(16384);
    expect(metricsOf({ ...p, metadata: { ...p.metadata, unitsPerEm: 2048 } }).unitsPerEm).toBe(2048);
  });
});

describe('opentype: 非 BMP と cmap format 12 (ビルド → 再読込)', () => {
  const project = projectWith(CPS);
  const buffer = buildFontBuffer(project);

  it('opentype.js で読み戻すと、BMP・非 BMP・境界の全文字が .notdef にならず対応するグリフになる', () => {
    const font = parseFontBuffer(buffer);
    expect(font.numGlyphs).toBe(1 + CPS.length);
    for (const cp of CPS) {
      const g = font.charToGlyph(String.fromCodePoint(cp));
      expect(g.index, `U+${cp.toString(16)}`).not.toBe(0);
      expect(g.name).not.toBe('.notdef');
    }
    expect(font.charToGlyph('𠮷').name).toBe('u20BB7');
    expect(font.charToGlyph('あ').name).toBe('uni3042');
    expect(font.charToGlyph('😀').name).toBe('u1F600');
  });

  it('cmap に format 4 (BMP) と format 12 (platform 3 / encoding 10) の両サブテーブルがある', () => {
    const subs = cmapSubtables(buffer);
    expect(subs.some((s) => s.format === 4 && s.platform === 3 && s.encoding === 1)).toBe(true);
    expect(subs.some((s) => s.format === 12 && s.platform === 3 && s.encoding === 10)).toBe(true);
  });

  it('format 12 を自前でバイト列からパースしても、全コードポイントが opentype.js と同じグリフを指す', () => {
    const map = readFormat12(buffer)!;
    expect(map).not.toBeNull();
    const font = parseFontBuffer(buffer);
    for (const cp of CPS) {
      expect(map.get(cp), `U+${cp.toString(16)}`).toBe(font.charToGlyph(String.fromCodePoint(cp)).index);
    }
    expect(map.get(0x20bb7)).toBeGreaterThan(0);
    expect(map.has(0x41)).toBe(false); // 描いていない文字は含まれない
  });

  it('マップされていない文字は .notdef (インデックス 0) にフォールバックする', () => {
    const font = parseFontBuffer(buffer);
    const g = font.charToGlyph('Z');
    expect(g.index).toBe(0);
    expect(g.name).toBe('.notdef');
  });

  it('BMP だけのフォントでも読み戻せる', () => {
    const font = parseFontBuffer(buildFontBuffer(projectWith([0x41, 0x3042])));
    expect(font.charToGlyph('A').name).toBe('uni0041');
    expect(font.charToGlyph('あ').index).not.toBe(0);
  });
});

describe('opentype: .notdef とグリフ内容', () => {
  it('インデックス 0 は必ず .notdef。未描画なら標準の枠 (外側 + 内側の穴の 2 輪郭)', () => {
    const { font } = buildFont(projectWith([0x41]));
    const g0 = font.glyphs.get(0);
    expect(g0.name).toBe('.notdef');
    expect(g0.path.commands.filter((c) => c.type === 'M')).toHaveLength(2);
    const reread = parseFontBuffer(font.toArrayBuffer());
    expect(reread.glyphs.get(0).name).toBe('.notdef');
    // 外側は反時計回り (+)、内側の穴は時計回り (−) → 面積は外側 − 内側で正
    const area = signedArea(reread.glyphs.get(0).path.commands as never);
    expect(area).toBeGreaterThan(0);
  });

  it('.notdef に手書きのストロークがあれば、標準の枠ではなく手書きを採用する', () => {
    const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => 1 });
    store.addStroke('.notdef', horizontalStroke(500));
    store.addStroke(store.ensureGlyph(0x41), horizontalStroke());
    const { font } = buildFont(store.project);
    const g0 = font.glyphs.get(0);
    expect(g0.name).toBe('.notdef');
    expect(g0.path.commands.filter((c) => c.type === 'M')).toHaveLength(1); // 手書きの 1 画 = 1 輪郭
    const bb = g0.getBoundingBox();
    near(bb.y1, 800 - 520); // 手書き: EM y=480..520 → フォント y=280..320
    near(bb.y2, 800 - 480);
  });

  it('defaultNotdefPath: 枠の寸法は advance と upm から決まる', () => {
    const p = defaultNotdefPath({ unitsPerEm: 1000, ascender: 800, descender: -200 }, 1000);
    const xs = p.commands.filter((c) => c.x !== undefined).map((c) => c.x!);
    expect(Math.min(...xs)).toBe(100);
    expect(Math.max(...xs)).toBe(900);
  });

  it('座標変換が輪郭に正しく効く: 水平線 (EM y=230..270) → フォント y = 530..570', () => {
    const font = parseFontBuffer(buildFontBuffer(projectWith([0x3042])));
    const bb = font.charToGlyph('あ').getBoundingBox();
    near(bb.y1, 530);
    near(bb.y2, 570);
    near(bb.x1, 180); // 丸いキャップ込み: 200 − 20
    near(bb.x2, 620);
  });

  it('輪郭の向き: y 上向きに反転した後も全ストロークが同じ向き (反時計回り) で、重なりが穴にならない', () => {
    const font = parseFontBuffer(buildFontBuffer(projectWith([0x3042])));
    expect(signedArea(font.charToGlyph('あ').path.commands as never)).toBeGreaterThan(0);
  });

  it('unitsPerEm 2048 では座標と advanceWidth が比例して拡大される', () => {
    const p = projectWith([0x3042], { unitsPerEm: 2048, ascender: 1638, descender: -410 });
    const font = parseFontBuffer(buildFontBuffer(p));
    expect(font.unitsPerEm).toBe(2048);
    const g = font.charToGlyph('あ');
    expect(g.advanceWidth).toBe(2048);
    near(g.getBoundingBox().x2, 620 * 2.048, 3);
  });

  it('ストロークの無い文字は既定で含めず、includeEmpty で空グリフとして含める', () => {
    const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => 1 });
    store.ensureGlyph(0x41);
    store.addStroke(store.ensureGlyph(0x42), horizontalStroke());
    const a = buildFont(store.project);
    expect(a.codePoints).toEqual([0x42]);
    expect(a.skipped).toEqual([{ key: 'U+0041', reason: 'no-strokes' }]);
    const b = buildFont(store.project, { includeEmpty: true });
    expect(b.codePoints).toEqual([0x41, 0x42]);
  });

  it('非表示ストロークはフォントに含めない', () => {
    const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => 1 });
    const key = store.ensureGlyph(0x41);
    const s = store.addStroke(key, horizontalStroke());
    store.setStrokeVisible(key, s.id, false);
    expect(buildFont(store.project).codePoints).toEqual([]);
  });

  it('不正・重複したグリフ名は uniXXXX / uXXXXX に置き換える', () => {
    const p = projectWith([0x41, 0x42, 0x20bb7]);
    const bad: Project = {
      ...p,
      canvases: {
        ...p.canvases,
        'U+0041': { ...p.canvases['U+0041']!, glyphName: 'has space' },
        'U+0042': { ...p.canvases['U+0042']!, glyphName: '.notdef' },
        'U+20BB7': { ...p.canvases['U+20BB7']!, glyphName: 'x' },
      },
    };
    const { font } = buildFont(bad);
    const names = Array.from({ length: font.glyphs.length }, (_, i) => font.glyphs.get(i).name);
    expect(names).toEqual(['.notdef', 'uni0041', 'uni0042', 'x']);
  });

  it('保存 → 読み込み → フォント出力の全工程 (非 BMP を含む) が通る', () => {
    const p = projectWith([0x3042, 0x20bb7]);
    const r = parseProject(serializeProject(p, { includeCachedOutline: false })); // 輪郭はフォント側で再構築
    if (!r.ok) throw new Error('unreachable');
    const font = parseFontBuffer(buildFontBuffer(r.value));
    expect(font.charToGlyph('𠮷').name).toBe('u20BB7');
  });

  it('ファミリー名・スタイル名を指定でき、出力は OpenType のシグネチャを持つ', () => {
    const buf = buildFontBuffer(projectWith([0x41]), { familyName: 'Rhizo Hand', styleName: 'Bold' });
    const sig = new DataView(buf).getUint32(0);
    expect([0x4f54544f, 0x00010000]).toContain(sig); // 'OTTO' or TrueType
    expect(buf.byteLength).toBeGreaterThan(200);
  });

  it('書き出すのは採用中の案だけ (別の案の内容は含まれない)。採用を切り替えると内容が変わる', () => {
    const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => 1 });
    const key = store.ensureGlyph(0x3042);
    store.addStroke(key, horizontalStroke(250)); // 案1: EM y=250 → フォント y=550
    const v1 = store.getCanvas(key)!.activeVariantId;
    store.createVariant(key); // 案2 を採用
    store.addStroke(key, horizontalStroke(650)); // 案2: EM y=650 → フォント y=150
    const bbox = () => parseFontBuffer(buildFont(store.project).font.toArrayBuffer()).charToGlyph('あ').getBoundingBox();
    near(bbox().y1, 130);
    near(bbox().y2, 170);
    store.setActiveVariant(key, v1);
    near(bbox().y1, 530);
    near(bbox().y2, 570);
  });

  it('ゴミ箱の文字は書き出さない (skipped に trashed)。復元すると含まれる', () => {
    const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => 1 });
    for (const cp of [0x41, 0x20bb7]) store.addStroke(store.ensureGlyph(cp), horizontalStroke());
    store.softDeleteGlyph('U+20BB7');
    const built = buildFont(store.project);
    expect(built.codePoints).toEqual([0x41]);
    expect(built.skipped).toContainEqual({ key: 'U+20BB7', reason: 'trashed' });
    expect(parseFontBuffer(built.font.toArrayBuffer()).charToGlyph('𠮷').index).toBe(0);
    store.restoreGlyph('U+20BB7');
    expect(buildFont(store.project).codePoints).toEqual([0x41, 0x20bb7]);
  });

  it('採用中の案が空 (別の案にだけ描いた) 文字は、既定ではフォントに含めない', () => {
    const store = new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => 1 });
    const key = store.ensureGlyph(0x41);
    store.addStroke(key, horizontalStroke());
    store.createVariant(key); // 空の案を採用
    expect(buildFont(store.project).codePoints).toEqual([]);
  });
});
