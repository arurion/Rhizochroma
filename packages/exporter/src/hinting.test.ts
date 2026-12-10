import { describe, expect, it } from 'vitest';
import { DEFAULT_HINT_PPEM, hintCommands, hintGrid, type HintCommand } from './hinting';
import { buildFont, buildFontBuffer, canvasToFontPath, metricsOf, parseFontBuffer } from './opentype';
import { projectWith, readFormat12 } from './testUtil';

const UPM = 1000;
const P16 = { ppem: 16 }; // 格子 1000 / 16 = 62.5 → 63 (整数にそろえる)
const G = hintGrid(UPM, 16);

/** 反時計回り (y 上向き) の長方形 */
const rect = (x0: number, y0: number, x1: number, y1: number): HintCommand[] => [
  { type: 'M', x: x0, y: y0 },
  { type: 'L', x: x1, y: y0 },
  { type: 'L', x: x1, y: y1 },
  { type: 'L', x: x0, y: y1 },
  { type: 'Z' },
];
const xs = (cmds: HintCommand[]): number[] => [...new Set(cmds.flatMap((c) => (c.type === 'Z' ? [] : [c.x])))].sort((a, b) => a - b);
const ys = (cmds: HintCommand[]): number[] => [...new Set(cmds.flatMap((c) => (c.type === 'Z' ? [] : [c.y])))].sort((a, b) => a - b);
const types = (cmds: HintCommand[]): string => cmds.map((c) => c.type).join('');
const allFinite = (cmds: HintCommand[]): boolean => cmds.every((c) => Object.values(c).every((v) => typeof v === 'string' || Number.isFinite(v)));

describe('hintGrid', () => {
  it('格子は整数 (unitsPerEm / ppem を丸める)', () => {
    expect(hintGrid(1000, 16)).toBe(63);
    expect(hintGrid(2048, 16)).toBe(128);
    expect(hintGrid(1000, 32)).toBe(31);
  });

  it('ppem は 6〜64 にクランプ、不正値は既定 (16) へ。格子は 1 以上', () => {
    expect(hintGrid(1000, 1)).toBe(hintGrid(1000, 6));
    expect(hintGrid(1000, 9999)).toBe(hintGrid(1000, 64));
    expect(hintGrid(1000, Number.NaN)).toBe(hintGrid(1000, DEFAULT_HINT_PPEM));
    expect(hintGrid(16, 64)).toBe(1);
  });
});

describe('hintCommands: ステム', () => {
  it('直立ステムの幅が格子の整数倍になり、左端も格子に乗る', () => {
    const out = hintCommands(rect(103, 0, 163, 500), UPM, P16);
    const [a, b] = xs(out);
    expect(b! - a!).toBe(G); // 60 → 1 格子
    expect(a! % G).toBe(0);
    expect(ys(out)).toEqual([0, 500]); // ベースラインはそのまま 0
  });

  it('太いステムは最も近い整数倍へ (140 → 2 格子)', () => {
    const out = hintCommands(rect(100, 0, 240, 500), UPM, P16);
    const [a, b] = xs(out);
    expect(b! - a!).toBe(2 * G);
    expect(a! % G).toBe(0);
  });

  it('水平ステムがベースライン付近にあれば 0 から始まる', () => {
    const out = hintCommands(rect(100, 8, 500, 70), UPM, P16);
    expect(ys(out)).toEqual([0, G]);
  });

  it('半格子に満たない細線は太らせない (幅を保ち、位置だけ格子へ寄せる)', () => {
    const out = hintCommands(rect(100, 0, 120, 500), UPM, P16);
    const [a, b] = xs(out);
    expect(b! - a!).toBeCloseTo(20, 9);
    expect(a! % G === 0 || b! % G === 0).toBe(true);
  });

  it('幅の変化が上限 (既定 ±30%) を超えるときは、幅を丸めずに位置だけ寄せる', () => {
    const out = hintCommands(rect(103, 0, 143, 500), UPM, P16); // 幅 40 → 63 は +57%
    const [a, b] = xs(out);
    expect(b! - a!).toBeCloseTo(40, 9);
    const loose = xs(hintCommands(rect(103, 0, 143, 500), UPM, { ...P16, maxStemChange: 1 }));
    expect(loose[1]! - loose[0]!).toBe(G);
  });

  it('上限内 (幅 100 → 2 格子 126 は +26%) なら丸める', () => {
    const [a, b] = xs(hintCommands(rect(100, 0, 200, 500), UPM, P16));
    expect(b! - a!).toBe(2 * G);
  });

  it('幅が maxStem (0.15em) を超える塊はステムにしない (幅は変わらない)', () => {
    const out = hintCommands(rect(100, 200, 400, 500), UPM, P16);
    expect(xs(out)).toEqual([100, 400]);
    expect(ys(out)).toEqual([200, 500]);
  });

  it('傾いた辺 (斜め線) には触らない', () => {
    const diag: HintCommand[] = [
      { type: 'M', x: 100, y: 300 },
      { type: 'L', x: 400, y: 500 },
      { type: 'L', x: 440, y: 470 },
      { type: 'L', x: 140, y: 270 },
      { type: 'Z' },
    ];
    expect(hintCommands(diag, UPM, P16)).toEqual(diag);
  });

  it('入力を変更せず、コマンドの並びと数は変わらず、座標は有限', () => {
    const input = rect(103, 5, 163, 500);
    const copy = JSON.parse(JSON.stringify(input)) as HintCommand[];
    const out = hintCommands(input, UPM, P16);
    expect(input).toEqual(copy);
    expect(types(out)).toBe(types(input));
    expect(allFinite(out)).toBe(true);
  });

  it('冪等: 2 回かけても同じ', () => {
    const once = hintCommands(rect(103, 5, 163, 500), UPM, P16);
    expect(hintCommands(once, UPM, P16)).toEqual(once);
  });

  it('ppem を上げる (格子が細かくなる) と動きが小さくなる', () => {
    expect(hintGrid(1000, 32)).toBeLessThan(hintGrid(1000, 16));
    const out = hintCommands(rect(103, 0, 163, 500), UPM, { ppem: 32 });
    const [a, b] = xs(out);
    const g = hintGrid(UPM, 32);
    expect((b! - a!) % g).toBe(0);
  });
});

describe('hintCommands: 曲線とベースライン', () => {
  // 中心 (300, 90) 半径 100 の円 (4 本の三次ベジェ)。下端は y = -10 (ベースラインより少し下)
  const k = 0.5523 * 100;
  const cx = 300;
  const cy = 90;
  const circle: HintCommand[] = [
    { type: 'M', x: cx + 100, y: cy },
    { type: 'C', x1: cx + 100, y1: cy + k, x2: cx + k, y2: cy + 100, x: cx, y: cy + 100 },
    { type: 'C', x1: cx - k, y1: cy + 100, x2: cx - 100, y2: cy + k, x: cx - 100, y: cy },
    { type: 'C', x1: cx - 100, y1: cy - k, x2: cx - k, y2: cy - 100, x: cx, y: cy - 100 },
    { type: 'C', x1: cx + k, y1: cy - 100, x2: cx + 100, y2: cy - k, x: cx + 100, y: cy },
    { type: 'Z' },
  ];

  it('ベースライン付近の極値点は y = 0 になり、形は壊れない (並び・有限・高さ保存)', () => {
    const out = hintCommands(circle, UPM, P16);
    expect(types(out)).toBe(types(circle));
    expect(allFinite(out)).toBe(true);
    const lo = Math.min(...ys(out));
    const hi = Math.max(...ys(out));
    expect(lo).toBeCloseTo(0, 9);
    expect(hi - lo).toBeCloseTo(200, 6); // 点が 1 つだけ動くときは輪郭ごと平行移動
  });

  it('snapBaseline: false ならベースラインに触らない', () => {
    expect(hintCommands(circle, UPM, { ...P16, snapBaseline: false })).toEqual(circle);
  });

  it('ベースラインから遠い極値点は動かさない', () => {
    const high = circle.map((c) => (c.type === 'Z' ? c : shiftY(c, 400)));
    expect(hintCommands(high, UPM, P16)).toEqual(high);
  });

  it('Z が無い輪郭・点が少ない輪郭は触らない', () => {
    const open: HintCommand[] = [{ type: 'M', x: 1, y: 1 }, { type: 'L', x: 50, y: 3 }];
    expect(hintCommands(open, UPM, P16)).toEqual(open);
    expect(hintCommands([], UPM, P16)).toEqual([]);
  });
});

function shiftY(c: Exclude<HintCommand, { type: 'Z' }>, dy: number): HintCommand {
  const r = { ...c } as Record<string, number | string>;
  for (const key of ['y', 'y1', 'y2']) if (typeof r[key] === 'number') r[key] = (r[key] as number) + dy;
  return r as unknown as HintCommand;
}

describe('buildFont({ hinting })', () => {
  const project = () => projectWith([0x3042]);
  const bbox = (buf: ArrayBuffer) => parseFontBuffer(buf).charToGlyph('あ').getBoundingBox();

  it('hinting 無し (未指定 / false) は出力が変わらない', () => {
    const a = buildFont(project());
    const b = buildFont(project(), { hinting: false });
    const cmds = (f: ReturnType<typeof buildFont>) => Array.from({ length: f.font.glyphs.length }, (_, i) => f.font.glyphs.get(i).path.commands);
    expect(cmds(b)).toEqual(cmds(a));
  });

  it('hinting 有りで水平線の太さが格子の整数倍になる (変化が上限内のとき)、書き出し・読み戻しでも保たれる', () => {
    // ppem 24: 格子 42。元の太さ 40 → 42 (+5%) は上限内なので丸まる。直線辺 (L) の y が格子に乗る
    const g = hintGrid(1000, 24);
    const read = (hint?: { ppem: number }) => {
      const font = parseFontBuffer(buildFontBuffer(project(), hint ? { hinting: hint } : {}));
      return font.charToGlyph('あ').path.commands as unknown as HintCommand[];
    };
    const lys = (cmds: HintCommand[]) => [...new Set(cmds.flatMap((c) => (c.type === 'L' ? [c.y] : [])))].sort((a, b) => a - b);
    const plain = lys(read());
    expect(plain[plain.length - 1]! - plain[0]!).toBe(40); // 元の太さ
    const hinted = lys(read({ ppem: 24 }));
    expect(hinted).toHaveLength(2);
    expect(hinted[0]! % g).toBe(0);
    expect(hinted[1]! - hinted[0]!).toBe(g);
    // 横の長さ (丸い端の x 方向) は変わらない
    const bb = (b: ArrayBuffer) => parseFontBuffer(b).charToGlyph('あ').getBoundingBox();
    const a = bb(buildFontBuffer(project()));
    const h2 = bb(buildFontBuffer(project(), { hinting: { ppem: 24 } }));
    expect(h2.x2 - h2.x1).toBe(a.x2 - a.x1);
  });

  it('太さ 40 を 1 格子 (63) へ丸めると +57% なので、既定の上限 ±30% では幅を丸めない', () => {
    const thick = (hint: object) => {
      const cmds = parseFontBuffer(buildFontBuffer(project(), { hinting: hint })).charToGlyph('あ').path.commands as unknown as HintCommand[];
      const y = cmds.flatMap((c) => (c.type === 'L' ? [c.y] : []));
      return Math.max(...y) - Math.min(...y);
    };
    expect(thick({ ppem: 16 })).toBe(40); // 太らない
    expect(thick({ ppem: 16, maxStemChange: 1 })).toBe(G); // 上限を緩めれば 1 格子へ
  });

  it('cmap / 非 BMP が壊れない (同じ文字集合、format 12 が出る)', () => {
    const p = projectWith([0x3042, 0x20bb7, 0x1f600]);
    const plain = buildFont(p);
    const hinted = buildFont(p, { hinting: true });
    expect(hinted.codePoints).toEqual(plain.codePoints);
    const buf = hinted.font.toArrayBuffer();
    const font = parseFontBuffer(buf);
    for (const ch of ['あ', '𠮷', '😀']) expect(font.charToGlyph(ch).index).toBeGreaterThan(0);
    const f12 = readFormat12(buf);
    expect(f12).not.toBeNull();
    expect(f12!.has(0x20bb7)).toBe(true);
    expect(f12!.has(0x1f600)).toBe(true);
  });

  it('全グリフの座標が有限で、グリフ数・名前が変わらない', () => {
    const p = projectWith([0x3042, 0x3044]);
    const plain = buildFont(p);
    const hinted = buildFont(p, { hinting: true });
    expect(hinted.font.numGlyphs).toBe(plain.font.numGlyphs);
    for (let i = 0; i < hinted.font.glyphs.length; i++) {
      const g = hinted.font.glyphs.get(i);
      expect(g.name).toBe(plain.font.glyphs.get(i).name);
      expect(allFinite(g.path.commands as unknown as HintCommand[])).toBe(true);
    }
  });

  it('canvasToFontPath: hint を渡さなければ従来どおり', () => {
    const p = project();
    const key = Object.keys(p.canvases).find((k) => k !== '.notdef')!;
    const m = metricsOf(p);
    const a = canvasToFontPath(p.canvases[key]!, m).commands;
    const b = canvasToFontPath(p.canvases[key]!, m, undefined).commands;
    expect(b).toEqual(a);
  });
});
