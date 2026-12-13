/**
 * フォントの設定 (プロジェクトごと)。作業用のプロジェクト名 (`metadata.title`) とは別に持ち、
 * 書き出す .otf の名前・メタデータ・ウェイトなどを決める。すべて任意で、未設定なら書き出し側が既定を使う
 * (ファミリー名 = プロジェクト名、スタイル = Regular、ウェイト = 400、PostScript 名 = ファミリー名-スタイル名 から自動)。
 */
export interface FontSettings {
  /** ファミリー名 (日本語・英語可)。未設定ならプロジェクト名 */
  familyName?: string;
  /** PostScript 名。書き出し時に必ず ASCII へ整える。未設定ならファミリー名-スタイル名から自動 */
  postScriptName?: string;
  /** スタイル名 (既定 Regular) */
  styleName?: string;
  /** ウェイト値 (OS/2 usWeightClass、1〜1000。既定 400) */
  weightClass?: number;
  /** バージョン文字列 (既定 `Version 0.1`) */
  version?: string;
  /** ベンダー ID (OS/2 achVendID。印字可能な ASCII の 1〜4 文字) */
  vendorId?: string;
  designer?: string;
  copyright?: string;
  /** ライセンス (名前 ID 13) */
  license?: string;
  /** ライセンスの URL (名前 ID 14) */
  licenseUrl?: string;
  /** .otf をダウンロードするときのファイル名 (拡張子 .otf は自動で付く) */
  fileName?: string;
}

export const FONT_TEXT_KEYS = ['familyName', 'postScriptName', 'styleName', 'version', 'designer', 'copyright', 'license', 'licenseUrl', 'fileName'] as const;
export const MAX_FONT_TEXT_LENGTH = 2000;
export const DEFAULT_WEIGHT_CLASS = 400;
export const DEFAULT_VERSION = 'Version 0.1';
export const DEFAULT_STYLE_NAME = 'Regular';

/** ウェイト値の定型 (CSS / OpenType の標準の名前) */
export const WEIGHT_CLASSES: readonly { value: number; label: string }[] = [
  { value: 100, label: 'Thin' },
  { value: 200, label: 'ExtraLight' },
  { value: 300, label: 'Light' },
  { value: 400, label: 'Regular' },
  { value: 500, label: 'Medium' },
  { value: 600, label: 'SemiBold' },
  { value: 700, label: 'Bold' },
  { value: 800, label: 'ExtraBold' },
  { value: 900, label: 'Black' },
];

/** ライセンスの定型入力 (名前 ID 13 の本文と、名前 ID 14 の URL) */
export const LICENSE_PRESETS: readonly { id: string; label: string; text: string; url: string }[] = [
  {
    id: 'ofl',
    label: 'SIL OFL 1.1',
    text: 'This Font Software is licensed under the SIL Open Font License, Version 1.1. This license is available with a FAQ at: https://openfontlicense.org',
    url: 'https://openfontlicense.org',
  },
  {
    id: 'mit',
    label: 'MIT',
    text: 'Permission is hereby granted, free of charge, to any person obtaining a copy of this font software, to deal in it without restriction, under the terms of the MIT License.',
    url: 'https://opensource.org/license/mit',
  },
];

/** ベンダー ID として有効か: 印字可能な ASCII (32〜126) の 1〜4 文字 (前後の空白は除いたもの) */
export function isValidVendorId(v: string): boolean {
  return v.length >= 1 && v.length <= 4 && /^[\x20-\x7e]+$/.test(v);
}

/**
 * 任意の入力を FontSettings に整える。未知のキー・空の文字列・不正な値は取り除き、取り除いた不正な値は警告にする。
 * 何も残らなければ value は undefined。入力は変更しない。
 */
export function sanitizeFontSettings(input: unknown): { value: FontSettings | undefined; warnings: string[] } {
  const warnings: string[] = [];
  if (input === undefined) return { value: undefined, warnings };
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { value: undefined, warnings: ['metadata.font: must be an object; dropped'] };
  const src = input as Record<string, unknown>;
  const out: FontSettings = {};
  for (const key of FONT_TEXT_KEYS) {
    const v = src[key];
    if (v === undefined) continue;
    if (typeof v !== 'string') {
      warnings.push(`metadata.font.${key}: must be a string; dropped`);
      continue;
    }
    const t = v.trim();
    if (t === '') continue;
    if (t.length > MAX_FONT_TEXT_LENGTH) {
      warnings.push(`metadata.font.${key}: longer than ${MAX_FONT_TEXT_LENGTH} characters; dropped`);
      continue;
    }
    out[key] = t;
  }
  if (src.vendorId !== undefined) {
    if (typeof src.vendorId !== 'string') warnings.push('metadata.font.vendorId: must be a string; dropped');
    else {
      // 前後の空白は取る (ID の途中や末尾の空白詰めは書き出しで行う)
      const t = src.vendorId.trim();
      if (t !== '' && isValidVendorId(t)) out.vendorId = t;
      else if (t !== '') warnings.push('metadata.font.vendorId: must be 1-4 printable ASCII characters; dropped');
    }
  }
  if (src.weightClass !== undefined) {
    const w = src.weightClass;
    if (typeof w === 'number' && Number.isInteger(w) && w >= 1 && w <= 1000) out.weightClass = w;
    else warnings.push('metadata.font.weightClass: must be an integer 1-1000; dropped');
  }
  return { value: Object.keys(out).length > 0 ? out : undefined, warnings };
}
