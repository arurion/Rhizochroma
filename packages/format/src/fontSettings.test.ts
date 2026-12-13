import { describe, expect, it } from 'vitest';
import { LICENSE_PRESETS, MAX_FONT_TEXT_LENGTH, WEIGHT_CLASSES, isValidVendorId, sanitizeFontSettings } from './fontSettings';
import { FORMAT_VERSION, createProject, validateProject } from './schema';
import { parseProject, serializeProject } from './serializer';
import { ProjectStore } from './store';

const newStore = () => {
  let t = 1_700_000_000_000;
  return new ProjectStore(createProject({ now: '2026-12-05T00:00:00Z' }), { now: () => (t += 1000) });
};

describe('sanitizeFontSettings', () => {
  it('文字列は前後の空白を除く。空文字・未知のキーは捨てる。何も残らなければ undefined', () => {
    expect(sanitizeFontSettings({ familyName: '  手書き体  ', designer: '', foo: 'x' })).toEqual({ value: { familyName: '手書き体' }, warnings: [] });
    expect(sanitizeFontSettings({ designer: '  ', foo: 1 }).value).toBeUndefined();
    expect(sanitizeFontSettings(undefined)).toEqual({ value: undefined, warnings: [] });
    expect(sanitizeFontSettings({}).value).toBeUndefined();
  });

  it('全項目の往復: 日本語・英語どちらも可', () => {
    const all = { familyName: '手書き体', postScriptName: 'TegakiFont', styleName: 'Regular', weightClass: 400, version: 'Version 1.0', vendorId: 'RZCH', designer: '手書 太郎', copyright: '© 2026 手書 太郎', license: 'SIL OFL 1.1', licenseUrl: 'https://openfontlicense.org', fileName: '手書き体' };
    expect(sanitizeFontSettings(all)).toEqual({ value: all, warnings: [] });
  });

  it('不正な値は警告つきで捨てる: ベンダー ID (5 文字・非 ASCII)、ウェイト (小数・範囲外)、文字列でない値、長すぎる文字列', () => {
    const r = sanitizeFontSettings({ vendorId: 'ABCDE', weightClass: 450.5, designer: 42, copyright: 'x'.repeat(MAX_FONT_TEXT_LENGTH + 1), familyName: 'OK' });
    expect(r.value).toEqual({ familyName: 'OK' });
    expect(r.warnings).toHaveLength(4);
    expect(sanitizeFontSettings({ vendorId: '日本', weightClass: 0 }).warnings).toHaveLength(2);
    expect(sanitizeFontSettings({ weightClass: 1001 }).value).toBeUndefined();
    expect(sanitizeFontSettings({ weightClass: 1000 }).value).toEqual({ weightClass: 1000 });
    expect(sanitizeFontSettings([1]).warnings).toHaveLength(1);
    expect(sanitizeFontSettings('x').value).toBeUndefined();
  });

  it('ベンダー ID: 印字可能な ASCII の 1〜4 文字 (空白を含んでもよい)', () => {
    expect(['A', 'AB', 'ABCD', 'AB D', 'a~1!'].every(isValidVendorId)).toBe(true);
    expect(['', 'ABCDE', 'あ', 'A\u0000'].some(isValidVendorId)).toBe(false);
  });

  it('定型: ウェイトは 100〜900 の 9 段階 (Regular = 400)、ライセンスは SIL OFL 1.1 と MIT', () => {
    expect(WEIGHT_CLASSES.map((w) => w.value)).toEqual([100, 200, 300, 400, 500, 600, 700, 800, 900]);
    expect(WEIGHT_CLASSES.find((w) => w.value === 400)!.label).toBe('Regular');
    expect(LICENSE_PRESETS.map((l) => l.label)).toEqual(['SIL OFL 1.1', 'MIT']);
    expect(LICENSE_PRESETS[0]!.text).toContain('SIL Open Font License, Version 1.1');
    expect(LICENSE_PRESETS.every((l) => l.url.startsWith('https://'))).toBe(true);
  });

  it('入力は変更しない', () => {
    const input = { familyName: ' A ', vendorId: 'TOOLONG' };
    const copy = JSON.parse(JSON.stringify(input));
    sanitizeFontSettings(input);
    expect(input).toEqual(copy);
  });
});

describe('metadata.font の保存と移行', () => {
  it('新規プロジェクトは font を持たない。保存 → 読み込みで保たれる', () => {
    const s = newStore();
    expect(s.project.metadata.font).toBeUndefined();
    s.setFontSettings({ familyName: '手書き体', weightClass: 500, vendorId: 'RZCH' });
    const back = parseProject(serializeProject(s.project));
    expect(back.ok && back.value.metadata.font).toEqual({ familyName: '手書き体', weightClass: 500, vendorId: 'RZCH' });
    expect(back.ok && back.warnings).toEqual([]);
  });

  it('1.2.0 以前 (font 無し) はそのまま読め、版が 1.3.0 になる', () => {
    const p = JSON.parse(JSON.stringify(createProject({ now: '2026-12-05T00:00:00Z' }))) as Record<string, unknown>;
    p.formatVersion = '1.2.0';
    const r = validateProject(p);
    expect(r.ok && r.value.formatVersion).toBe(FORMAT_VERSION);
    expect(r.ok && r.value.metadata.font).toBeUndefined();
  });

  it('壊れた font は警告つきで捨てる (読み込み自体は成功する)', () => {
    const p = JSON.parse(JSON.stringify(createProject({ now: '2026-12-05T00:00:00Z' }))) as { metadata: Record<string, unknown> };
    p.metadata.font = { familyName: 'OK', vendorId: 'TOOLONG', weightClass: 'bold' };
    const r = validateProject(p);
    expect(r.ok && r.value.metadata.font).toEqual({ familyName: 'OK' });
    expect(r.ok && r.warnings.length).toBe(2);
    p.metadata.font = 'x';
    const r2 = validateProject(p);
    expect(r2.ok && r2.value.metadata.font).toBeUndefined();
  });
});

describe('ProjectStore.setFontSettings', () => {
  it('値を足す・変える・消す (空文字 / undefined)。変わらなければ false。更新日時が進み、通知される', () => {
    const s = newStore();
    const reasons: string[] = [];
    s.subscribe((_p, r) => reasons.push(r));
    const t0 = s.project.metadata.updatedAt;
    expect(s.setFontSettings({ familyName: ' 手書き体 ', styleName: 'Bold' })).toBe(true);
    expect(s.project.metadata.font).toEqual({ familyName: '手書き体', styleName: 'Bold' });
    expect(s.project.metadata.updatedAt).not.toBe(t0);
    expect(reasons).toContain('setFontSettings');
    expect(s.setFontSettings({ familyName: '手書き体' })).toBe(false); // 同じ
    expect(s.setFontSettings({ styleName: '' })).toBe(true); // 消す
    expect(s.project.metadata.font).toEqual({ familyName: '手書き体' });
    expect(s.setFontSettings({ familyName: undefined })).toBe(true);
    expect(s.project.metadata.font).toBeUndefined(); // 空になれば font ごと持たない
    expect(s.setFontSettings({ styleName: '' })).toBe(false);
  });

  it('不正な値 (5 文字のベンダー ID・範囲外のウェイト) は設定されず、ほかの項目は保たれる', () => {
    const s = newStore();
    s.setFontSettings({ designer: '太郎' });
    expect(s.setFontSettings({ vendorId: 'ABCDE', weightClass: 2000 })).toBe(false);
    expect(s.project.metadata.font).toEqual({ designer: '太郎' });
    expect(s.setFontSettings({ weightClass: 700 })).toBe(true);
    expect(s.project.metadata.font).toEqual({ designer: '太郎', weightClass: 700 });
  });

  it('不正な値を渡しても、その項目の以前の有効な値は消えない (実機で見つかった不具合の回帰)', () => {
    const s = newStore();
    s.setFontSettings({ vendorId: 'RZCH', weightClass: 700, designer: '太郎' });
    expect(s.setFontSettings({ vendorId: '日本', weightClass: 5000 })).toBe(false);
    expect(s.project.metadata.font).toEqual({ vendorId: 'RZCH', weightClass: 700, designer: '太郎' });
    expect(s.setFontSettings({ vendorId: 'TOOLONG', designer: '花子' })).toBe(true); // 有効な項目だけ反映
    expect(s.project.metadata.font).toEqual({ vendorId: 'RZCH', weightClass: 700, designer: '花子' });
    expect(s.setFontSettings({ vendorId: '   ' })).toBe(true); // 空白だけ = 空にする
    expect(s.project.metadata.font).toEqual({ weightClass: 700, designer: '花子' });
  });

  it('プロジェクト名 (title) とは別: title を変えても font は変わらない', () => {
    const s = newStore();
    s.setFontSettings({ familyName: 'Mine' });
    s.setTitle('作業用の名前');
    expect(s.project.metadata.title).toBe('作業用の名前');
    expect(s.project.metadata.font).toEqual({ familyName: 'Mine' });
  });
});
