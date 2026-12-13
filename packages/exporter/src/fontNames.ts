/**
 * フォント名の安全化。
 *
 * CFF の Name INDEX と `name` テーブルの PostScript 名 (nameID 6) は ASCII (33〜126、ただし `[](){}<>/%` と空白を除く)
 * でなければならない。日本語のプロジェクト名がそのまま入ると、Chrome の OTS (OpenType Sanitizer) が
 * `CFF : Failed to parse Name INDEX data` で .otf を拒否する (実機の不具合)。
 * 日本語などのファミリー名は捨てずに、`name` テーブルの日本語 (ja) レコードとして別に書く。
 */

/** 英語名・PostScript 名が空になったときの既定 */
export const FALLBACK_FAMILY = 'Rhizochroma Font';
export const FALLBACK_POSTSCRIPT_NAME = 'RhizochromaFont';

/** PostScript 名の最大長 (OpenType 仕様) */
export const MAX_POSTSCRIPT_NAME_LENGTH = 63;

/** PostScript 名に使えない ASCII 記号 */
const PS_FORBIDDEN = new Set('[](){}<>/%'.split(''));

/**
 * PostScript 名にする: 印字可能な ASCII (33〜126) から禁止記号と空白を除き、63 文字までにする。
 * 英数字が 1 つも残らなければ (空・記号だけ) `fallback` (既定 `RhizochromaFont`)。`fallback` 自身も同じ規則で整える。
 */
export function sanitizePostScriptName(raw: string, fallback: string = FALLBACK_POSTSCRIPT_NAME): string {
  const clean = (s: string): string => {
    let out = '';
    for (const ch of s) {
      const c = ch.codePointAt(0)!;
      if (c >= 33 && c <= 126 && !PS_FORBIDDEN.has(ch)) out += ch;
    }
    out = out.slice(0, MAX_POSTSCRIPT_NAME_LENGTH);
    return /[A-Za-z0-9]/.test(out) ? out : ''; // 記号 (例: `-`) だけが残ったものは名前にしない
  };
  return clean(raw) || clean(fallback) || FALLBACK_POSTSCRIPT_NAME;
}

/** ファミリー名・スタイル名の最大長 (読みやすさと、古い環境の 31〜63 文字の制限への配慮) */
export const MAX_NAME_LENGTH = 63;

/**
 * 英語名 (ファミリー名・スタイル名など) にする: 印字可能な ASCII (32〜126) だけを残し、空白を整える。
 * `requireLetter` のときは、英字 (A-Z, a-z) を 1 文字以上含まなければ fallback にする
 * (「プロジェクト32」から数字の `32` だけが残る、記号だけが残る、といった断片を英語名にしないため)。
 */
export function asciiName(raw: string, fallback: string, requireLetter = false): string {
  let out = '';
  for (const ch of raw) {
    const c = ch.codePointAt(0)!;
    out += c >= 32 && c <= 126 ? ch : ' ';
  }
  const t = out.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH).trim();
  if (t === '' || (requireLetter && !/[A-Za-z]/.test(t))) return fallback;
  return t;
}

export interface ResolvedFontNames {
  /** 英語のファミリー名 (ASCII) */
  familyEn: string;
  /** 元のファミリー名 (非 ASCII を含むときだけ。`name` テーブルの日本語レコードに書く)。ASCII だけなら null */
  familyLocal: string | null;
  styleName: string;
  fullNameEn: string;
  /** PostScript 名 (ASCII。CFF の Name INDEX にも入る) */
  postScriptName: string;
}

/**
 * 与えられたファミリー名・スタイル名・PostScript 名 (任意) から、書き出す名前を決める。
 * PostScript 名の指定が無い・無効なら、ファミリー名 (英語) とスタイル名から作る (`Family-Style`)。
 */
export function resolveFontNames(input: { family: string; style?: string; postScriptName?: string }): ResolvedFontNames {
  const rawFamily = Array.from(input.family.trim()).slice(0, MAX_NAME_LENGTH).join('');
  const familyEn = asciiName(rawFamily, FALLBACK_FAMILY, true);
  const styleName = asciiName(input.style ?? 'Regular', 'Regular');
  const compact = (s: string): string => s.replace(/\s/g, '');
  const derived = `${sanitizePostScriptName(compact(familyEn))}-${sanitizePostScriptName(compact(styleName), 'Regular')}`;
  const ps = input.postScriptName !== undefined && input.postScriptName.trim() !== '' ? sanitizePostScriptName(input.postScriptName, derived) : sanitizePostScriptName(derived);
  return {
    familyEn,
    familyLocal: rawFamily !== '' && rawFamily !== familyEn ? rawFamily : null,
    styleName,
    fullNameEn: `${familyEn} ${styleName}`,
    postScriptName: ps,
  };
}

/** ダウンロードするファイル名の本体の最大長 */
export const MAX_FILE_BASE_LENGTH = 100;

/**
 * 出力ファイル名にする: ファイル名に使えない文字 (`\ / : * ? " < > |` と制御文字) を除き、前後の空白とドットを落とし、
 * 末尾の `.otf` (大文字小文字不問) は一度外してから付け直す。空になれば fallbackBase。日本語のファイル名は可。
 */
export function resolveOutputFileName(raw: string | undefined, fallbackBase: string): string {
  const clean = (v: string): string => {
    let t = '';
    for (const ch of v) {
      const c = ch.codePointAt(0)!;
      if (c < 32 || c === 127 || '\\/:*?"<>|'.includes(ch)) continue;
      t += ch;
    }
    t = t.trim().replace(/\.otf$/i, '').replace(/^[\s.]+|[\s.]+$/g, '');
    return Array.from(t).slice(0, MAX_FILE_BASE_LENGTH).join('').trim();
  };
  return `${clean(raw ?? '') || clean(fallbackBase) || FALLBACK_POSTSCRIPT_NAME}.otf`;
}
