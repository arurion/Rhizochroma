export interface FontCheckResult {
  supported: boolean;
  error?: string;
  results: { codePoint: number; ok: boolean }[];
}

const MISSING_FAMILY = 'RhizochromaNoSuchFont';

function ink(ctx: CanvasRenderingContext2D, font: string, ch: string): string {
  ctx.clearRect(0, 0, 96, 96);
  ctx.font = font;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#000';
  ctx.fillText(ch, 8, 72);
  return Array.from(ctx.getImageData(0, 0, 96, 96).data).join(',');
}

/**
 * 書き出した .otf をブラウザの FontFace API で読み戻し、各文字が .notdef (= 他フォントへの
 * フォールバック) にならず、フォント自身のグリフで描かれるかを確かめる。
 * 「読み込めたフォントで描いた画像」と「存在しないフォントだけで描いた画像 (= フォールバック)」を
 * 比較し、違えばそのフォントにグリフがある、と判定する。非 BMP (U+10000 以降) の確認に使う。
 */
export async function checkFontInBrowser(buffer: ArrayBuffer, codePoints: readonly number[]): Promise<FontCheckResult> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
    return { supported: false, results: [], error: 'このブラウザは FontFace API に対応していません' };
  }
  const family = `RhizoCheck${Date.now()}`;
  let face: FontFace | null = null;
  try {
    face = new FontFace(family, buffer);
    await face.load();
    document.fonts.add(face);
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 96;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { supported: false, results: [], error: 'Canvas 2D を取得できません' };
    const results = codePoints.map((codePoint) => {
      const ch = String.fromCodePoint(codePoint);
      const withFont = ink(ctx, `64px "${family}", "${MISSING_FAMILY}"`, ch);
      const fallback = ink(ctx, `64px "${MISSING_FAMILY}"`, ch);
      return { codePoint, ok: withFont !== fallback };
    });
    return { supported: true, results };
  } catch (e) {
    return { supported: true, results: [], error: e instanceof Error ? e.message : String(e) };
  } finally {
    if (face) document.fonts.delete(face);
  }
}

/** ブラウザに読み込んだ試し打ち用のフォント。使い終わったら dispose で外す。 */
export interface LoadedFont {
  family: string;
  dispose(): void;
}

/**
 * 書き出した .otf のバッファを FontFace として読み込む (試し打ちの表示用)。
 * FontFace API が無い・読み込みに失敗したときは null と理由を返す。
 */
export async function loadFontFace(buffer: ArrayBuffer): Promise<{ font: LoadedFont | null; error?: string }> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
    return { font: null, error: 'このブラウザは FontFace API に対応していません' };
  }
  const family = `RhizoTrial${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  try {
    const face = new FontFace(family, buffer);
    await face.load();
    document.fonts.add(face);
    return { font: { family, dispose: () => void document.fonts.delete(face) } };
  } catch (e) {
    return { font: null, error: e instanceof Error ? e.message : String(e) };
  }
}
