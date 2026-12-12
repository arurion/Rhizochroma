import { glyphKey, ligaKey, ligatureGlyphName, ligatureLabel, type Project } from '@rhizochroma/format';
import { describe, expect, it } from 'vitest';
import { buildFont } from './opentype';
import { projectWith } from './testUtil';
import { traceText } from './traceText';

const YO = 0x3088;
const RI = 0x308a;
function withLiga(p: Project, seq: number[]): string {
  const key = ligaKey(seq);
  p.canvases[key] = { ...structuredClone(p.canvases[glyphKey(seq[0]!)]!), glyphName: ligatureGlyphName(seq), unicode: null, label: ligatureLabel(seq) };
  p.ligatures = [...(p.ligatures ?? []), { sequence: seq, target: key }];
  return key;
}
const buf = (p: Project, opts = {}): ArrayBuffer => buildFont(p, opts).font.toArrayBuffer();

describe('traceText: 書き出したフォントを読み戻して、文字がどのグリフになるかを返す', () => {
  it('通常の文字・未登録の文字 (.notdef)・サロゲートペア', () => {
    const b = buf(projectWith([0x3042, 0x20bb7]));
    expect(traceText(b, 'あ𠮷ん')).toEqual([
      { text: 'あ', glyphName: 'uni3042', glyphIndex: expect.any(Number), kind: 'char' },
      { text: '𠮷', glyphName: 'u20BB7', glyphIndex: expect.any(Number), kind: 'char' },
      { text: 'ん', glyphName: '.notdef', glyphIndex: 0, kind: 'notdef' },
    ]);
  });

  it('合字: 「より」→ 専用グリフ 1 つ。構成文字の片方だけなら合字にならない。繰り返しも', () => {
    const p = projectWith([YO, RI]);
    const key = withLiga(p, [YO, RI]);
    const b = buf(p);
    const t = traceText(b, 'よりよ');
    expect(t.map((x) => [x.text, x.kind, x.glyphName])).toEqual([['より', 'ligature', 'uni3088_uni308A'], ['よ', 'char', 'uni3088']]);
    expect(traceText(b, 'りよ').map((x) => x.kind)).toEqual(['char', 'char']);
    expect(traceText(b, 'よりより').map((x) => x.text)).toEqual(['より', 'より']);
    expect(key).toBe('liga:U+3088+U+308A');
  });

  it('既存の文字への置換 (より → ゟ)、最長一致 (abc は ab より優先)', () => {
    const p = projectWith([YO, RI, 0x309f, 0x61, 0x62, 0x63, 0x58, 0x59]);
    p.ligatures = [
      { sequence: [0x61, 0x62], target: 'U+0058' },
      { sequence: [0x61, 0x62, 0x63], target: 'U+0059' },
      { sequence: [YO, RI], target: 'U+309F' },
    ];
    const b = buf(p);
    expect(traceText(b, 'より')).toEqual([{ text: 'より', glyphName: 'uni309F', glyphIndex: expect.any(Number), kind: 'ligature' }]);
    expect(traceText(b, 'abc').map((x) => [x.text, x.glyphName])).toEqual([['abc', 'uni0059']]);
    expect(traceText(b, 'abx').map((x) => [x.text, x.kind])).toEqual([['ab', 'ligature'], ['x', 'notdef']]);
  });

  it('合字が無い (GSUB なし) フォント・空文字列・スクリプトの指定', () => {
    const b = buf(projectWith([0x3042]));
    expect(traceText(b, '')).toEqual([]);
    expect(traceText(b, 'あ').map((x) => x.kind)).toEqual(['char']);
    const p = projectWith([YO, RI]);
    withLiga(p, [YO, RI]);
    const only = buf(p, { ligatureScripts: ['kana'] });
    expect(traceText(only, 'より', 'kana').map((x) => x.kind)).toEqual(['ligature']);
    expect(traceText(only, 'より', 'latn').map((x) => x.kind)).toEqual(['char', 'char']); // この文書では latn に合字を登録していない
  });
});
