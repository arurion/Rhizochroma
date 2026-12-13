import { DEFAULT_STYLE_NAME, DEFAULT_VERSION, DEFAULT_WEIGHT_CLASS, type FontSettings, type Project } from '@rhizochroma/format';
import { resolveFontNames, resolveOutputFileName, type ResolvedFontNames } from './fontNames';

/** プロジェクトの設定 (と、呼び出し側の上書き) から決まる、書き出すフォントの名前とメタデータ。 */
export interface ProjectFont {
  names: ResolvedFontNames;
  weightClass: number;
  version: string;
  /** OS/2 achVendID (4 文字に空白で詰めたもの)。未設定なら undefined (opentype.js の既定のまま) */
  vendorId: string | undefined;
  designer: string | undefined;
  copyright: string | undefined;
  license: string | undefined;
  licenseUrl: string | undefined;
  /** ダウンロードするファイル名 (.otf つき) */
  fileName: string;
}

export interface ProjectFontOverrides {
  familyName?: string;
  styleName?: string;
  postScriptName?: string;
  weightClass?: number;
}

/**
 * `project.metadata.font` (未設定の項目は既定) から、書き出すフォントの名前・メタデータを決める。
 * 既定: ファミリー名 = プロジェクト名、スタイル = Regular、ウェイト = 400、バージョン = Version 0.1、
 * PostScript 名 = ファミリー名-スタイル名 (ASCII)、ファイル名 = PostScript 名。
 * スタジオの書き出し・試し打ち・設定画面の「書き出される名前」の表示は、すべてこの関数を通す。
 */
export function resolveProjectFont(project: Project, overrides: ProjectFontOverrides = {}): ProjectFont {
  const fs: FontSettings = project.metadata.font ?? {};
  const names = resolveFontNames({
    family: overrides.familyName ?? fs.familyName ?? project.metadata.title,
    style: overrides.styleName ?? fs.styleName ?? DEFAULT_STYLE_NAME,
    postScriptName: overrides.postScriptName ?? fs.postScriptName,
  });
  return {
    names,
    weightClass: overrides.weightClass ?? fs.weightClass ?? DEFAULT_WEIGHT_CLASS,
    version: fs.version ?? DEFAULT_VERSION,
    vendorId: fs.vendorId === undefined ? undefined : fs.vendorId.padEnd(4, ' ').slice(0, 4),
    designer: fs.designer,
    copyright: fs.copyright,
    license: fs.license,
    licenseUrl: fs.licenseUrl,
    fileName: resolveOutputFileName(fs.fileName, names.postScriptName),
  };
}
