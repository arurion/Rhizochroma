import { describe, expect, it } from 'vitest';
import { FALLBACK_POSTSCRIPT_NAME, MAX_FILE_BASE_LENGTH, resolveOutputFileName } from './fontNames';
import { buildFont, parseFontBuffer } from './opentype';
import { resolveProjectFont } from './projectFont';
import { projectWith } from './testUtil';

const read = (p: ReturnType<typeof projectWith>, opts = {}) => {
  const font = parseFontBuffer(buildFont(p, opts).font.toArrayBuffer());
  return { font, win: (font.names as unknown as { windows: Record<string, Record<string, string>> }).windows, os2: font.tables.os2 as { usWeightClass: number; achVendID: string } };
};

describe('resolveOutputFileName', () => {
  it('.otf を付ける。すでに .otf (大文字小文字不問) なら重ねない。日本語のファイル名は可', () => {
    expect(resolveOutputFileName('MyFont', 'x')).toBe('MyFont.otf');
    expect(resolveOutputFileName('MyFont.otf', 'x')).toBe('MyFont.otf');
    expect(resolveOutputFileName('MyFont.OTF', 'x')).toBe('MyFont.otf');
    expect(resolveOutputFileName('手書き体', 'x')).toBe('手書き体.otf');
    expect(resolveOutputFileName('a.b.c', 'x')).toBe('a.b.c.otf');
  });
  it('使えない文字 (パス区切り・: * ? " < > | ・制御文字) を除き、前後の空白とドットを落とす', () => {
    expect(resolveOutputFileName('a/b\\c:d*e?f"g<h>i|j', 'x')).toBe('abcdefghij.otf');
    expect(resolveOutputFileName('  ..My Font.. ', 'x')).toBe('My Font.otf');
    expect(resolveOutputFileName('a\u0000b\nc', 'x')).toBe('abc.otf');
    expect(resolveOutputFileName('../../etc/passwd', 'x')).toBe('etcpasswd.otf'); // パスをたどる指定を無効にする
  });
  it('空・未指定・全部使えない文字なら fallback。長すぎれば切る', () => {
    expect(resolveOutputFileName(undefined, 'Base-Regular')).toBe('Base-Regular.otf');
    expect(resolveOutputFileName('   ', 'Base')).toBe('Base.otf');
    expect(resolveOutputFileName('///', 'Base')).toBe('Base.otf');
    expect(resolveOutputFileName('.otf', 'Base')).toBe('Base.otf');
    expect(resolveOutputFileName('', '')).toBe(`${FALLBACK_POSTSCRIPT_NAME}.otf`);
    expect(Array.from(resolveOutputFileName('あ'.repeat(300), 'x')).length).toBe(MAX_FILE_BASE_LENGTH + 4);
  });
});

describe('resolveProjectFont: プロジェクトの設定 → 書き出すフォントの名前・メタデータ', () => {
  it('設定が無ければ既定: ファミリー名 = プロジェクト名、Regular、400、Version 0.1、ファイル名 = PostScript 名', () => {
    const p = projectWith([0x3042]);
    p.metadata.title = 'Test';
    const f = resolveProjectFont(p);
    expect(f.names).toMatchObject({ familyEn: 'Test', familyLocal: null, styleName: 'Regular', postScriptName: 'Test-Regular' });
    expect([f.weightClass, f.version, f.vendorId, f.designer, f.copyright, f.license, f.licenseUrl]).toEqual([400, 'Version 0.1', undefined, undefined, undefined, undefined, undefined]);
    expect(f.fileName).toBe('Test-Regular.otf');
  });
  it('作業用のプロジェクト名とは別に、フォントの名前を持てる', () => {
    const p = projectWith([0x3042]);
    p.metadata.title = '作業用プロジェクト32';
    p.metadata.font = { familyName: 'Tegaki Sans', styleName: 'Bold', weightClass: 700, fileName: '手書きサンズ', vendorId: 'RZ' };
    const f = resolveProjectFont(p);
    expect(f.names).toMatchObject({ familyEn: 'Tegaki Sans', styleName: 'Bold', postScriptName: 'TegakiSans-Bold', fullNameEn: 'Tegaki Sans Bold' });
    expect(f.weightClass).toBe(700);
    expect(f.fileName).toBe('手書きサンズ.otf');
    expect(f.vendorId).toBe('RZ  '); // 4 文字に空白で詰める
  });
  it('呼び出し側の上書きが設定より優先される', () => {
    const p = projectWith([0x3042]);
    p.metadata.font = { familyName: 'A', weightClass: 300 };
    expect(resolveProjectFont(p, { familyName: 'B', weightClass: 900 })).toMatchObject({ names: { familyEn: 'B' }, weightClass: 900 });
  });
});

describe('buildFont: フォントの設定が .otf に反映される (読み戻し)', () => {
  it('既定のウェイトは 400 (Regular)', () => {
    expect(read(projectWith([0x3042])).os2.usWeightClass).toBe(400);
  });

  it('名前・バージョン・作者・著作権・ライセンス・ベンダー ID・ウェイトが入る', () => {
    const p = projectWith([0x3042]);
    p.metadata.font = { familyName: 'Tegaki Sans', styleName: 'Bold', weightClass: 700, version: 'Version 1.2', vendorId: 'RZCH', designer: 'Taro', copyright: 'Copyright 2026 Taro', license: 'SIL OFL 1.1', licenseUrl: 'https://openfontlicense.org' };
    const { win, os2 } = read(p);
    expect(win.fontFamily!.en).toBe('Tegaki Sans');
    expect(win.fontSubfamily!.en).toBe('Bold');
    expect(win.fullName!.en).toBe('Tegaki Sans Bold');
    expect(win.postScriptName!.en).toBe('TegakiSans-Bold');
    expect(win.version!.en).toBe('Version 1.2');
    expect(win.designer!.en).toBe('Taro');
    expect(win.copyright!.en).toBe('Copyright 2026 Taro');
    expect(win.license!.en).toBe('SIL OFL 1.1');
    expect(win.licenseURL!.en).toBe('https://openfontlicense.org');
    expect(os2.usWeightClass).toBe(700);
    expect(os2.achVendID).toBe('RZCH');
  });

  it('日本語の名前・作者・著作権は ja レコードにも入る。英語名は ASCII', () => {
    const p = projectWith([0x3042]);
    p.metadata.title = '作業用';
    p.metadata.font = { familyName: '手書き体', designer: '手書 太郎', copyright: '© 2026 手書 太郎', license: 'ライセンス' };
    const { win } = read(p);
    expect(win.fontFamily!.en).toBe('Rhizochroma Font');
    expect(win.fontFamily!.ja).toBe('手書き体');
    expect(win.fullName!.ja).toBe('手書き体 Regular');
    expect(win.designer!.ja).toBe('手書 太郎');
    expect(win.copyright!.ja).toBe('© 2026 手書 太郎');
    expect(win.license!.ja).toBe('ライセンス');
    expect(win.postScriptName!.en).toBe('RhizochromaFont-Regular');
  });

  it('作業用のプロジェクト名が日本語でも、フォントの設定が英語ならその名前になる', () => {
    const p = projectWith([0x3042]);
    p.metadata.title = 'プロジェクト32';
    p.metadata.font = { familyName: 'Hand Writing' };
    const { win } = read(p);
    expect(win.fontFamily!.en).toBe('Hand Writing');
    expect(win.fontFamily!.ja).toBeUndefined();
    expect(win.postScriptName!.en).toBe('HandWriting-Regular');
  });
});
