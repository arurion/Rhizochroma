import { describe, expect, it } from 'vitest';
import { MAX_RANGE_EXPANSION, parseGlyphInput, splitScalars } from './unicode';

const p = (s: string) => parseGlyphInput(s);

describe('parseGlyphInput: 16 進のコードポイント表記', () => {
  it('U+ / u+ / 0x 接頭辞 (大文字小文字を区別しない)', () => {
    expect(p('U+3042')).toEqual({ scalars: [0x3042], invalid: [] });
    expect(p('u+10ffff')).toEqual({ scalars: [0x10ffff], invalid: [] });
    expect(p('0x20BB7')).toEqual({ scalars: [0x20bb7], invalid: [] });
    expect(p('0X20bb7')).toEqual({ scalars: [0x20bb7], invalid: [] });
    expect(p('U+41')).toEqual({ scalars: [0x41], invalid: [] }); // 4 桁未満でも可
    expect(p('U+0000041')).toEqual({ scalars: [0x41], invalid: [] }); // 0 埋めも可
  });

  it('複数: 空白・カンマ・セミコロン・読点で区切る。区切り無しで続けてもよい', () => {
    for (const sep of [' ', ',', ', ', ';', '、', '，', '  ,  ', '\t', '\n']) expect(p(`U+3042${sep}0x3044${sep}u+3046`).scalars, JSON.stringify(sep)).toEqual([0x3042, 0x3044, 0x3046]);
    expect(p('U+3042U+3044').scalars).toEqual([0x3042, 0x3044]);
    expect(p('0x3042U+3044').scalars).toEqual([0x3042, 0x3044]);
  });

  it('通常の文字と混ぜられる (表記は表記、それ以外は文字そのもの)', () => {
    expect(p('あU+3044う')).toEqual({ scalars: [0x3042, 0x3044, 0x3046], invalid: [] });
    expect(p('U+20BB7𠮷')).toEqual({ scalars: [0x20bb7, 0x20bb7], invalid: [] });
    expect(p('a 0x62 c').scalars).toEqual([0x61, 0x20, 0x62, 0x63]); // 通常の文字の空白は従来どおり 1 文字
  });

  it('範囲指定: U+3041..U+3043 / 後ろの接頭辞は省略可 / 0x でも可', () => {
    expect(p('U+3041..U+3043').scalars).toEqual([0x3041, 0x3042, 0x3043]);
    expect(p('U+3041..3043').scalars).toEqual([0x3041, 0x3042, 0x3043]);
    expect(p('0x41..0x43').scalars).toEqual([0x41, 0x42, 0x43]);
    expect(p('u+41..u+41').scalars).toEqual([0x41]);
    expect(p('U+41..U+43, U+3042').scalars).toEqual([0x41, 0x42, 0x43, 0x3042]);
  });

  it('範囲: 逆順・端がサロゲート/範囲外・大きすぎる範囲は無効。内側のサロゲートは読み飛ばす', () => {
    expect(p('U+3043..U+3041')).toEqual({ scalars: [], invalid: ['U+3043..U+3041'] });
    expect(p('U+D800..U+D802')).toEqual({ scalars: [], invalid: ['U+D800..U+D802'] });
    expect(p('U+41..U+110000').invalid).toEqual(['U+41..U+110000']);
    expect(p(`U+0..U+${(MAX_RANGE_EXPANSION).toString(16)}`).invalid).toHaveLength(1); // MAX_RANGE_EXPANSION + 1 件
    expect(p(`U+4E00..U+${(0x4e00 + MAX_RANGE_EXPANSION - 1).toString(16)}`).scalars).toHaveLength(MAX_RANGE_EXPANSION); // ちょうど上限は可
    expect(p('U+D7FF..U+E000').scalars).toEqual([0xd7ff, 0xe000]); // 内側のサロゲート (D800〜DFFF) を飛ばす
  });
});

describe('parseGlyphInput: 通常の文字との区別・無効な値', () => {
  it('単独の U や 0、接頭辞だけ・16 進でないものは、文字そのもの', () => {
    expect(p('U').scalars).toEqual([0x55]);
    expect(p('0').scalars).toEqual([0x30]);
    expect(p('U+').scalars).toEqual([0x55, 0x2b]);
    expect(p('0x').scalars).toEqual([0x30, 0x78]);
    expect(p('U+zz').scalars).toEqual([0x55, 0x2b, 0x7a, 0x7a]);
    expect(p('u0').scalars).toEqual([0x75, 0x30]);
    expect(p('00').scalars).toEqual([0x30, 0x30]);
  });

  it('表記として終わらないもの (直後が英数字) は表記と見なさず、文字として扱う', () => {
    expect(p('0xdog').scalars).toEqual([...'0xdog'].map((c) => c.codePointAt(0)!)); // 'd' の後ろの 'o' が英数字
    expect(p('U+3042x').scalars).toEqual([...'U+3042x'].map((c) => c.codePointAt(0)!));
    expect(p('U+3042!').scalars).toEqual([0x3042, 0x21]); // 記号は終端
  });

  it('単独サロゲート (D800〜DFFF) と U+10FFFF 超えは無効 (invalid に表記のまま入る)', () => {
    expect(p('U+D800')).toEqual({ scalars: [], invalid: ['U+D800'] });
    expect(p('0xDFFF')).toEqual({ scalars: [], invalid: ['0xDFFF'] });
    expect(p('u+d83d')).toEqual({ scalars: [], invalid: ['u+d83d'] });
    expect(p('U+110000')).toEqual({ scalars: [], invalid: ['U+110000'] });
    expect(p('0xFFFFFFFF')).toEqual({ scalars: [], invalid: ['0xFFFFFFFF'] });
    expect(p('U+123456789')).toEqual({ scalars: [], invalid: ['U+123456789'] }); // 桁あふれ
    expect(p('U+3042, U+D800, U+3044')).toEqual({ scalars: [0x3042, 0x3044], invalid: ['U+D800'] });
    // 境界: U+D7FF と U+E000 は有効、U+10FFFF は有効
    expect(p('U+D7FF U+E000 U+10FFFF').scalars).toEqual([0xd7ff, 0xe000, 0x10ffff]);
  });

  it('実際の単独サロゲート文字 (\\uD800) も従来どおり invalid。サロゲートペアは 1 文字', () => {
    expect(p('\ud800').invalid).toEqual(['\ud800']);
    expect(p('𠮷').scalars).toEqual([0x20bb7]);
    expect(p('a\ud83db').invalid).toEqual(['\ud83d']);
  });

  it('表記を含まない入力は splitScalars と同じ結果 (互換)', () => {
    for (const s of ['あいう', '𠮷a', 'hello world', '', '\ud800x', 'U 0 + x']) expect(p(s), s).toEqual(splitScalars(s));
  });

  it('空・空白だけ', () => {
    expect(p('')).toEqual({ scalars: [], invalid: [] });
    expect(p('U+3042 ').scalars).toEqual([0x3042]); // 表記の後ろの空白は区切り
  });
});
