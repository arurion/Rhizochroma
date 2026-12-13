import { DEFAULT_LIGATURE_SCRIPTS, parseFontBuffer } from './opentype';

/** 試し打ちの 1 要素: 入力の何文字分が、どのグリフになったか。 */
export interface TraceItem {
  /** 元の文字 (合字なら構成文字全体) */
  text: string;
  /** グリフ名 */
  glyphName: string;
  glyphIndex: number;
  /** 通常の文字 / 合字で置換された / 異体字 (基底 + 異体字選択子 → cmap Format 14 のグリフ) / .notdef (フォントに無い文字) */
  kind: 'char' | 'ligature' | 'variation' | 'notdef';
}

/**
 * 書き出したフォント (.otf のバッファ) を読み戻して、文字列がどのグリフになるかを返す。
 * 合字 (GSUB LookupType 4 / liga) は OpenType の規則どおりに適用する: 先頭グリフが一致する合字の集合を
 * 登録順に走査し、最初に最後まで一致したものを採用する (最長一致で登録されている前提)。
 * フォントに無い文字は、ブラウザのフォールバックフォントで描かれて気づけないことがあるので、
 * 描画とは別に、ここで `.notdef` として明示する。
 *
 * (opentype.js 自身の `stringToGlyphs` は、ラテン文字など一部のスクリプトにしか liga を適用しないため使わない。)
 */
/** 異体字選択子か (SVS: U+FE00..U+FE0F、IVS: U+E0100..U+E01EF) */
const isSelector = (ch: string | undefined): boolean => {
  const c = ch?.codePointAt(0);
  return c !== undefined && ((c >= 0xfe00 && c <= 0xfe0f) || (c >= 0xe0100 && c <= 0xe01ef));
};

/** cmap Format 14 (Non-Default UVS) から、(基底, 選択子) のグリフ番号。無ければ undefined */
function uvsGlyph(font: ReturnType<typeof parseFontBuffer>, base: number, selector: number): number | undefined {
  const cmap = font.tables.cmap as { varSelectorList?: Record<number, { nonDefaultUVS?: { uvsMappings?: Record<number, { glyphID: number }> } }> } | undefined;
  const g = cmap?.varSelectorList?.[selector]?.nonDefaultUVS?.uvsMappings?.[base]?.glyphID;
  return g !== undefined && g > 0 ? g : undefined;
}

export function traceText(buffer: ArrayBuffer, text: string, script: string = DEFAULT_LIGATURE_SCRIPTS[0]!): TraceItem[] {
  const font = parseFontBuffer(buffer);
  const hasGsub = font.tables.gsub !== undefined;
  const lig = hasGsub ? font.substitution.getLigatures('liga', script) : [];
  const chars = Array.from(text);
  const glyphs = chars.map((ch) => font.charToGlyph(ch).index);
  const out: TraceItem[] = [];
  for (let i = 0; i < glyphs.length; ) {
    // 異体字シーケンス: 基底の文字 + 異体字選択子。Format 14 に組があればその専用グリフ、無ければ選択子を無視して基底のグリフ
    if (isSelector(chars[i + 1]) && !isSelector(chars[i])) {
      const g = uvsGlyph(font, chars[i]!.codePointAt(0)!, chars[i + 1]!.codePointAt(0)!);
      const text = chars[i]! + chars[i + 1]!;
      if (g !== undefined) out.push({ text, glyphName: font.glyphs.get(g).name, glyphIndex: g, kind: 'variation' });
      else out.push({ text, glyphName: font.glyphs.get(glyphs[i]!).name, glyphIndex: glyphs[i]!, kind: glyphs[i] === 0 ? 'notdef' : 'char' });
      i += 2;
      continue;
    }
    const hit = lig.find((l) => l.sub.every((g, k) => glyphs[i + k] === g));
    if (hit) {
      out.push({ text: chars.slice(i, i + hit.sub.length).join(''), glyphName: font.glyphs.get(hit.by).name, glyphIndex: hit.by, kind: 'ligature' });
      i += hit.sub.length;
      continue;
    }
    const gi = glyphs[i]!;
    out.push({ text: chars[i]!, glyphName: font.glyphs.get(gi).name, glyphIndex: gi, kind: gi === 0 ? 'notdef' : 'char' });
    i++;
  }
  return out;
}
