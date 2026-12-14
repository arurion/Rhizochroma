import { createCanvasForCodePoint, glyphKey, isZeroWidthChar, labelFor, ligaKey, ligatureGlyphName, ligatureLabel, type Project } from '@rhizochroma/format';
import { describe, expect, it } from 'vitest';
import { buildFont, parseFontBuffer } from './opentype';
import { projectWith } from './testUtil';
import { traceText } from './traceText';

const ZWJ = 0x200d;
const MAN = 0x1f468;
const WOMAN = 0x1f469;
const GIRL = 0x1f467;
const BOY = 0x1f466;
const FAMILY = [MAN, ZWJ, WOMAN, ZWJ, GIRL, ZWJ, BOY]; // 👨‍👩‍👧‍👦 (7 個)

/** 専用の合字グリフ (描画つき) と規則を足す。from の描画を複製する */
function addLiga(p: Project, seq: number[], from: number): string {
  const key = ligaKey(seq);
  p.canvases[key] = { ...structuredClone(p.canvases[glyphKey(from)]!), glyphName: ligatureGlyphName(seq), unicode: null, label: ligatureLabel(seq) };
  p.ligatures = [...(p.ligatures ?? []), { sequence: seq, target: key }];
  return key;
}
const read = (p: Project, opts = {}) => {
  const built = buildFont(p, opts);
  return { built, buf: built.toArrayBuffer(), font: parseFontBuffer(built.toArrayBuffer()) };
};

describe('ゼロ幅の文字 (ZWJ など)', () => {
  it('判定・表示名・既定の送り幅は 0', () => {
    for (const cp of [0x200b, 0x200c, ZWJ, 0x2060, 0xfeff, 0xfe0e, 0xfe0f]) expect(isZeroWidthChar(cp), cp.toString(16)).toBe(true);
    for (const cp of [0x41, 0x3042, 0x20, 0x200e, 0x00a0, 0x1f468]) expect(isZeroWidthChar(cp), cp.toString(16)).toBe(false);
    expect(labelFor(ZWJ)).toBe('ZWJ'); // 見えないので名前を表示する
    expect(labelFor(0x3042)).toBe('あ');
    expect(createCanvasForCodePoint(ZWJ)).toMatchObject({ advanceWidth: 0, label: 'ZWJ', glyphName: 'uni200D' });
    expect(createCanvasForCodePoint(0x3042).advanceWidth).toBe(1000);
  });
});

describe('buildFont: ZWJ を含む合字 (家族の絵文字などのオリジナル絵文字)', () => {
  it('ZWJ が 0 画のままでも、警告なしで合字を書き出す。ZWJ は送り幅 0・空の輪郭のグリフとして自動で入る', () => {
    const p = projectWith([MAN, WOMAN, GIRL, BOY]); // ZWJ は描かない (キャンバスも無い)
    addLiga(p, FAMILY, MAN);
    const { built, font } = read(p);
    expect(built.warnings).toEqual([]);
    expect(built.ligatures).toHaveLength(1);
    expect(built.invisibleGlyphs).toEqual([ZWJ]);
    expect(built.codePoints).toEqual([ZWJ, BOY, GIRL, MAN, WOMAN].sort((a, b) => a - b));
    const z = font.charToGlyph('\u200D');
    expect(z.name).toBe('uni200D');
    expect(z.advanceWidth).toBe(0);
    expect(z.path.commands).toHaveLength(0); // 空の輪郭
    expect(font.substitution.getLigatures('liga', 'DFLT')[0]!.sub).toHaveLength(7);
  });

  it('traceText: 家族の絵文字 (ZWJ つき) は 1 つの合字になる。途中までの並びは合字にならない', () => {
    const p = projectWith([MAN, WOMAN, GIRL, BOY]);
    addLiga(p, FAMILY, MAN);
    const { buf } = read(p);
    const family = String.fromCodePoint(...FAMILY);
    expect(traceText(buf, family).map((x) => [x.kind, x.text === family])).toEqual([['ligature', true]]);
    expect(traceText(buf, family + family).map((x) => x.kind)).toEqual(['ligature', 'ligature']);
    const partial = String.fromCodePoint(MAN, ZWJ, WOMAN);
    expect(traceText(buf, partial).map((x) => x.kind)).toEqual(['char', 'char', 'char']); // 👨 ZWJ 👩 (ZWJ はフォントにあるので notdef ではない)
    expect(traceText(buf, '\u200D').map((x) => [x.kind, x.glyphName])).toEqual([['char', 'uni200D']]);
  });

  it('ZWNJ・ZWSP・VS16 (U+FE0F)・複数種のゼロ幅文字を混ぜた合字も書き出せる (どれも自動で空グリフ)', () => {
    const p = projectWith([0x41, 0x42]);
    addLiga(p, [0x41, 0x200c, 0x42, 0x200b, 0x41], 0x41);
    addLiga(p, [0x42, 0xfe0f], 0x42); // VS16 を構成要素にする合字
    const { built, font } = read(p);
    expect(built.warnings).toEqual([]);
    expect(built.invisibleGlyphs).toEqual([0x200b, 0x200c, 0xfe0f]);
    expect(built.ligatures).toHaveLength(2);
    for (const cp of [0x200b, 0x200c, 0xfe0f]) expect(font.charToGlyph(String.fromCodePoint(cp)).advanceWidth, cp.toString(16)).toBe(0);
  });

  it('ユーザーが描いた ZWJ のグリフがあれば、それを使う (自動の空グリフにしない)。送り幅はそのキャンバスの値', () => {
    const p = projectWith([MAN, WOMAN, ZWJ]);
    p.canvases[glyphKey(ZWJ)]!.advanceWidth = 120;
    addLiga(p, [MAN, ZWJ, WOMAN], MAN);
    const { built, font } = read(p);
    expect(built.invisibleGlyphs).toEqual([]);
    expect(font.charToGlyph('\u200D').advanceWidth).toBe(120);
    expect(font.charToGlyph('\u200D').path.commands.length).toBeGreaterThan(0);
  });

  it('合字に使われていない ZWJ は (描画が無ければ) 書き出さない。ゴミ箱の ZWJ のキャンバスも使われなければ入らない', () => {
    const p = projectWith([MAN, WOMAN]);
    p.canvases[glyphKey(ZWJ)] = createCanvasForCodePoint(ZWJ);
    const { built } = read(p);
    expect(built.invisibleGlyphs).toEqual([]);
    expect(built.codePoints).not.toContain(ZWJ);
    expect(built.skipped).toContainEqual({ key: glyphKey(ZWJ), reason: 'no-strokes' });
    // 合字が参照すれば、キャンバスが空でも (ゴミ箱でも) 自動の空グリフとして入る
    p.canvases[glyphKey(ZWJ)]!.deletedAt = 1;
    addLiga(p, [MAN, ZWJ, WOMAN], MAN);
    const r2 = read(p);
    expect(r2.built.invisibleGlyphs).toEqual([ZWJ]);
    expect(r2.font.charToGlyph('\u200D').advanceWidth).toBe(0);
  });

  it('既存の Unicode グリフへの置換 (A ZWJ B → X) でも ZWJ は自動で入る', () => {
    const p = projectWith([0x41, 0x42, 0x58]);
    p.ligatures = [{ sequence: [0x41, ZWJ, 0x42], target: 'U+0058' }];
    const { built, buf } = read(p);
    expect(built.warnings).toEqual([]);
    expect(traceText(buf, 'A\u200DB').map((x) => [x.kind, x.glyphName])).toEqual([['ligature', 'uni0058']]);
  });

  it('構成要素のゼロ幅でない文字が無ければ、従来どおり警告する (ZWJ だけは免除される)', () => {
    const p = projectWith([MAN]); // WOMAN が無い
    addLiga(p, [MAN, ZWJ, WOMAN], MAN);
    const { built } = read(p);
    expect(built.ligatures).toEqual([]);
    expect(built.warnings).toHaveLength(1);
    expect(built.warnings[0]!.code).toBe('ligature-component-missing');
    // 「構成文字「…」のグリフがありません」に出るのは、本当に足りない文字 (👩) だけ。ZWJ は自動で入るので含まれない
    const missing = /構成文字「(.*?)」のグリフがありません/.exec(built.warnings[0]!.message)![1];
    expect(missing).toBe(String.fromCodePoint(WOMAN));
  });

  it('構成文字 24 個の合字: 長いグリフ名 (liga_XXXXXXXX) で書き出せる。名前は 63 文字以内で重複しない', () => {
    const cps = Array.from({ length: 12 }, (_, i) => 0x4e00 + i);
    const p = projectWith(cps);
    const seq: number[] = [];
    for (const cp of cps) seq.push(cp, ZWJ); // 12 + 12 = 24
    const seq2 = [...seq.slice(0, 22), cps[0]!, cps[1]!]; // 別の 24 個
    addLiga(p, seq, cps[0]!);
    addLiga(p, seq2, cps[0]!);
    const { built, font } = read(p);
    expect(built.warnings).toEqual([]);
    expect(built.ligatures).toHaveLength(2);
    const names = Array.from({ length: font.glyphs.length }, (_, i) => font.glyphs.get(i).name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((n) => n.length <= 63)).toBe(true);
    expect(names.filter((n) => n.startsWith('liga_'))).toHaveLength(2);
  });
});
