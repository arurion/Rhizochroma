import { describe, expect, it } from 'vitest';
import { buildFont, parseFontBuffer } from './opentype';
import { FALLBACK_FAMILY, FALLBACK_POSTSCRIPT_NAME, MAX_NAME_LENGTH, MAX_POSTSCRIPT_NAME_LENGTH, asciiName, resolveFontNames, sanitizePostScriptName } from './fontNames';
import { projectWith } from './testUtil';

/** PostScript 名として有効か: ASCII 33〜126、禁止記号なし、63 文字以内 */
const validPs = (s: string): boolean => s.length >= 1 && s.length <= MAX_POSTSCRIPT_NAME_LENGTH && /^[\x21-\x7e]+$/.test(s) && !/[[\](){}<>/%]/.test(s);

describe('sanitizePostScriptName', () => {
  it('印字可能な ASCII だけを残し、空白と禁止記号 [](){}<>/% を除く', () => {
    expect(sanitizePostScriptName('My Font-Bold')).toBe('MyFont-Bold');
    expect(sanitizePostScriptName('A/B(C)[D]{E}<F>%G')).toBe('ABCDEFG');
    expect(sanitizePostScriptName('Font_1.0~x')).toBe('Font_1.0~x');
  });
  it('日本語・絵文字などの非 ASCII は除き、有効な文字が残らなければ既定の ASCII 名にする', () => {
    expect(sanitizePostScriptName('プロジェクト')).toBe(FALLBACK_POSTSCRIPT_NAME);
    expect(sanitizePostScriptName('😀𠮷')).toBe(FALLBACK_POSTSCRIPT_NAME);
    expect(sanitizePostScriptName('')).toBe(FALLBACK_POSTSCRIPT_NAME);
    expect(sanitizePostScriptName('()[]{}<>/% ')).toBe(FALLBACK_POSTSCRIPT_NAME);
    expect(sanitizePostScriptName('日本語Font')).toBe('Font');
    expect(sanitizePostScriptName('日本語', 'Mine')).toBe('Mine');
    expect(sanitizePostScriptName('日本語', '日本語')).toBe(FALLBACK_POSTSCRIPT_NAME); // fallback 自身も整える
    expect(sanitizePostScriptName('手書き体-標準')).toBe(FALLBACK_POSTSCRIPT_NAME); // 記号 (-) だけが残るものも名前にしない
    expect(sanitizePostScriptName('_-.~')).toBe(FALLBACK_POSTSCRIPT_NAME);
  });
  it('63 文字までに切る', () => {
    expect(sanitizePostScriptName('A'.repeat(200))).toHaveLength(MAX_POSTSCRIPT_NAME_LENGTH);
  });
});

describe('asciiName', () => {
  it('印字可能な ASCII だけを残し、空白をひとつにして前後を除く', () => {
    expect(asciiName('  My   Font  ', 'x')).toBe('My Font');
    expect(asciiName('日本語 Font 2', 'x')).toBe('Font 2');
    expect(asciiName('', 'fb')).toBe('fb');
  });
  it('requireLetter: 英字が 1 つも無ければ (数字・記号の断片だけなら) fallback', () => {
    expect(asciiName('プロジェクト32', 'fb', true)).toBe('fb');
    expect(asciiName('()[]{}', 'fb', true)).toBe('fb');
    expect(asciiName('プロジェクト32', 'fb', false)).toBe('32');
    expect(asciiName('日本語 Font 2', 'fb', true)).toBe('Font 2');
  });
  it('長さの上限', () => {
    expect(asciiName('A'.repeat(200), 'x')).toHaveLength(MAX_NAME_LENGTH);
  });
});

describe('resolveFontNames', () => {
  it('ASCII の名前はそのまま: Family-Style', () => {
    expect(resolveFontNames({ family: 'Test' })).toEqual({ familyEn: 'Test', familyLocal: null, styleName: 'Regular', fullNameEn: 'Test Regular', postScriptName: 'Test-Regular' });
    expect(resolveFontNames({ family: 'My Font', style: 'Bold Italic' }).postScriptName).toBe('MyFont-BoldItalic');
  });
  it('日本語だけの名前: 英語名は既定、元の名前は familyLocal に残す', () => {
    const r = resolveFontNames({ family: 'プロジェクト32' });
    expect(r).toEqual({ familyEn: FALLBACK_FAMILY, familyLocal: 'プロジェクト32', styleName: 'Regular', fullNameEn: `${FALLBACK_FAMILY} Regular`, postScriptName: 'RhizochromaFont-Regular' });
  });
  it('混在: 英語部分を英語名に、全体を familyLocal に', () => {
    const r = resolveFontNames({ family: '日本語 Font 2' });
    expect(r.familyEn).toBe('Font 2');
    expect(r.familyLocal).toBe('日本語 Font 2');
    expect(r.postScriptName).toBe('Font2-Regular');
  });
  it('PostScript 名の指定は、無効な文字を除いて使う。使えなければ ファミリー名-スタイル名 から作る', () => {
    expect(resolveFontNames({ family: 'X', postScriptName: 'My-PS Name' }).postScriptName).toBe('My-PSName');
    expect(resolveFontNames({ family: 'Test', postScriptName: '日本語' }).postScriptName).toBe('Test-Regular');
    expect(resolveFontNames({ family: 'Test', postScriptName: '  ' }).postScriptName).toBe('Test-Regular');
  });
  it('スタイル名が非 ASCII でも Regular にする。空のファミリーは既定', () => {
    expect(resolveFontNames({ family: 'Test', style: '標準' }).styleName).toBe('Regular');
    expect(resolveFontNames({ family: '   ' }).familyEn).toBe(FALLBACK_FAMILY);
    expect(resolveFontNames({ family: '   ' }).familyLocal).toBeNull();
  });
});

/** CFF の Name INDEX (フォント名) を、バッファから直接読む (opentype.js を介さない) */
function cffFontName(buf: ArrayBuffer): string {
  const dv = new DataView(buf);
  const num = dv.getUint16(4);
  let cffOffset = -1;
  for (let i = 0; i < num; i++) {
    const rec = 12 + i * 16;
    const tag = String.fromCharCode(dv.getUint8(rec), dv.getUint8(rec + 1), dv.getUint8(rec + 2), dv.getUint8(rec + 3));
    if (tag === 'CFF ') cffOffset = dv.getUint32(rec + 8);
  }
  expect(cffOffset).toBeGreaterThan(0);
  const idx = cffOffset + dv.getUint8(cffOffset + 2); // ヘッダー長の直後が Name INDEX
  const count = dv.getUint16(idx);
  expect(count).toBe(1);
  const offSize = dv.getUint8(idx + 2);
  const read = (o: number): number => {
    let v = 0;
    for (let k = 0; k < offSize; k++) v = (v << 8) | dv.getUint8(idx + 3 + o * offSize + k);
    return v;
  };
  const dataStart = idx + 3 + (count + 1) * offSize - 1;
  let s = '';
  for (let k = read(0); k < read(1); k++) s += String.fromCharCode(dv.getUint8(dataStart + k));
  return s;
}

describe('buildFont: 日本語のプロジェクト名でも、Chrome の OTS が受け付ける名前になる (実機の不具合)', () => {
  const titles = ['プロジェクト32', '日本語 Font 2', 'Test', '😀𠮷', '()[]{}<>/%', '   ', 'あ'.repeat(200), 'A/B\\C%D', 'My  Font'];
  it.each(titles)('CFF の Name INDEX と name テーブルの PostScript 名は、有効な ASCII のみ: %s', (title) => {
    const p = projectWith([0x3042]);
    p.metadata.title = title;
    const buf = buildFont(p).font.toArrayBuffer();
    const cff = cffFontName(buf);
    expect(validPs(cff), `CFF name ${JSON.stringify(cff)}`).toBe(true);
    const font = parseFontBuffer(buf);
    const names = font.names as unknown as { windows: Record<string, Record<string, string>> };
    expect(names.windows.postScriptName!.en).toBe(cff);
    for (const key of ['fontFamily', 'fullName', 'postScriptName', 'fontSubfamily']) expect(names.windows[key]!.en, key).toMatch(/^[\x20-\x7e]+$/);
  });

  it('日本語のファミリー名は、日本語 (ja) の name レコードに残る (windows / unicode)。英語名は ASCII の既定', () => {
    const p = projectWith([0x3042]);
    p.metadata.title = 'プロジェクト32';
    const font = parseFontBuffer(buildFont(p).font.toArrayBuffer());
    const names = font.names as unknown as { windows: Record<string, Record<string, string>> };
    expect(names.windows.fontFamily!.en).toBe(FALLBACK_FAMILY);
    expect(names.windows.fontFamily!.ja).toBe('プロジェクト32');
    expect(names.windows.fullName!.ja).toBe('プロジェクト32 Regular');
    expect(names.windows.postScriptName!.en).toBe('RhizochromaFont-Regular');
  });

  it('ASCII の名前は ja レコードを作らない', () => {
    const p = projectWith([0x3042]);
    p.metadata.title = 'Test';
    const names = parseFontBuffer(buildFont(p).font.toArrayBuffer()).names as unknown as { windows: Record<string, Record<string, string>> };
    expect(names.windows.fontFamily!.ja).toBeUndefined();
    expect(names.windows.postScriptName!.en).toBe('Test-Regular');
  });

  it('familyName / postScriptName のオプション指定も同じく整えられる', () => {
    const p = projectWith([0x3042]);
    const buf = buildFont(p, { familyName: '手書き体', postScriptName: '手書き体-標準' }).font.toArrayBuffer();
    expect(validPs(cffFontName(buf))).toBe(true);
    expect(cffFontName(buf)).toBe('RhizochromaFont-Regular');
  });
});
