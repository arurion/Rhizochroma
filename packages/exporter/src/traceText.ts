import { DEFAULT_LIGATURE_SCRIPTS, parseFontBuffer } from './opentype';

/** 試し打ちの 1 要素: 入力の何文字分が、どのグリフになったか。 */
export interface TraceItem {
  /** 元の文字 (合字なら構成文字全体) */
  text: string;
  /** グリフ名 */
  glyphName: string;
  glyphIndex: number;
  /** 通常の文字 / 合字で置換された / .notdef (フォントに無い文字) */
  kind: 'char' | 'ligature' | 'notdef';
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
export function traceText(buffer: ArrayBuffer, text: string, script: string = DEFAULT_LIGATURE_SCRIPTS[0]!): TraceItem[] {
  const font = parseFontBuffer(buffer);
  const hasGsub = font.tables.gsub !== undefined;
  const lig = hasGsub ? font.substitution.getLigatures('liga', script) : [];
  const chars = Array.from(text);
  const glyphs = chars.map((ch) => font.charToGlyph(ch).index);
  const out: TraceItem[] = [];
  for (let i = 0; i < glyphs.length; ) {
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
