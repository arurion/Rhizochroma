/**
 * cmap Format 14 (Unicode 異体字シーケンス: SVS / IVS) の書き出し。
 *
 * `opentype.js` (2.0.0) は Format 14 を読めるが書けないので、`font.toArrayBuffer()` の結果の sfnt を後処理して、
 * `cmap` テーブルに Format 14 のサブテーブル (Platform 0, Encoding 5) を追記する。
 *
 * cmap のヘッダーに encoding record を 1 つ足すので、既存のサブテーブルの位置が 8 バイトずれる。
 * (Format 4 / 12 のサブテーブルは内部にテーブル先頭からの絶対位置を持たないので、そのまま動かしてよい。)
 * cmap の長さが変わるため、後続のテーブルの位置・各テーブルのチェックサム・head.checkSumAdjustment も計算し直す。
 */

export interface UvsMapping {
  /** 基底文字 (Unicode スカラ値) */
  base: number;
  /** 異体字選択子 (U+FE00..U+FE0F / U+E0100..U+E01EF) */
  selector: number;
  /** 置換先のグリフ番号 */
  glyph: number;
}

const CHECKSUM_MAGIC = 0xb1b0afba;
const pad4 = (n: number): number => (n + 3) & ~3;

/** 4 バイト単位のチェックサム (末尾は 0 で埋めて数える) */
function checksum(bytes: Uint8Array, start: number, length: number): number {
  let sum = 0;
  const end = start + length;
  for (let i = start; i < end; i += 4) {
    const w = ((bytes[i] ?? 0) << 24) | ((i + 1 < end ? bytes[i + 1]! : 0) << 16) | ((i + 2 < end ? bytes[i + 2]! : 0) << 8) | (i + 3 < end ? bytes[i + 3]! : 0);
    sum = (sum + (w >>> 0)) >>> 0;
  }
  return sum;
}

/** Format 14 のサブテーブルを作る (Default UVS は持たず、すべて Non-Default UVS)。 */
export function buildFormat14Subtable(mappings: readonly UvsMapping[]): Uint8Array {
  const bySelector = new Map<number, Map<number, number>>();
  for (const m of mappings) {
    if (!Number.isInteger(m.glyph) || m.glyph < 0 || m.glyph > 0xffff) throw new RangeError(`glyph id out of range for cmap format 14: ${m.glyph}`);
    if (!Number.isInteger(m.base) || m.base < 0 || m.base > 0x10ffff || !Number.isInteger(m.selector) || m.selector < 0 || m.selector > 0xffffff) throw new RangeError(`invalid variation sequence: ${m.base} ${m.selector}`);
    const inner = bySelector.get(m.selector) ?? new Map<number, number>();
    if (!inner.has(m.base)) inner.set(m.base, m.glyph); // 同じ組が重なったら、先のものを残す
    bySelector.set(m.selector, inner);
  }
  const selectors = [...bySelector.keys()].sort((a, b) => a - b);
  const headerLen = 10 + 11 * selectors.length;
  let total = headerLen;
  for (const s of selectors) total += 4 + 5 * bySelector.get(s)!.size;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, 14);
  dv.setUint32(2, total);
  dv.setUint32(6, selectors.length);
  let tableOffset = headerLen;
  selectors.forEach((sel, i) => {
    const rec = 10 + 11 * i;
    dv.setUint8(rec, (sel >> 16) & 0xff);
    dv.setUint8(rec + 1, (sel >> 8) & 0xff);
    dv.setUint8(rec + 2, sel & 0xff);
    dv.setUint32(rec + 3, 0); // defaultUVSOffset: なし
    dv.setUint32(rec + 7, tableOffset); // nonDefaultUVSOffset: このサブテーブルの先頭から
    const inner = [...bySelector.get(sel)!.entries()].sort((a, b) => a[0] - b[0]);
    dv.setUint32(tableOffset, inner.length);
    inner.forEach(([base, glyph], k) => {
      const o = tableOffset + 4 + 5 * k;
      dv.setUint8(o, (base >> 16) & 0xff);
      dv.setUint8(o + 1, (base >> 8) & 0xff);
      dv.setUint8(o + 2, base & 0xff);
      dv.setUint16(o + 3, glyph);
    });
    tableOffset += 4 + 5 * inner.length;
  });
  return out;
}

/**
 * sfnt のバッファの `cmap` に Format 14 のサブテーブル (Platform 0, Encoding 5) を追記した、新しいバッファを返す。
 * 異体字が無ければ、入力をそのまま返す。cmap が無い・すでに (0, 5) のレコードがある・壊れた sfnt は例外。
 */
export function appendCmapFormat14(buffer: ArrayBuffer, mappings: readonly UvsMapping[]): ArrayBuffer {
  if (mappings.length === 0) return buffer;
  const src = new Uint8Array(buffer);
  const dv = new DataView(buffer);
  if (src.length < 12) throw new Error('not an sfnt font');
  const numTables = dv.getUint16(4);
  interface Rec {
    tag: string;
    checkSum: number;
    offset: number;
    length: number;
    data: Uint8Array;
  }
  const recs: Rec[] = [];
  for (let i = 0; i < numTables; i++) {
    const r = 12 + 16 * i;
    const offset = dv.getUint32(r + 8);
    const length = dv.getUint32(r + 12);
    if (offset + length > src.length) throw new Error('corrupt sfnt table directory');
    recs.push({ tag: String.fromCharCode(src[r]!, src[r + 1]!, src[r + 2]!, src[r + 3]!), checkSum: dv.getUint32(r + 4), offset, length, data: src.slice(offset, offset + length) });
  }
  const cmap = recs.find((r) => r.tag === 'cmap');
  if (!cmap) throw new Error('font has no cmap table');

  // --- cmap を組み直す ---
  const cdv = new DataView(cmap.data.buffer, cmap.data.byteOffset, cmap.data.byteLength);
  const n = cdv.getUint16(2);
  const old: { platform: number; encoding: number; offset: number }[] = [];
  for (let i = 0; i < n; i++) old.push({ platform: cdv.getUint16(4 + 8 * i), encoding: cdv.getUint16(6 + 8 * i), offset: cdv.getUint32(8 + 8 * i) });
  if (old.some((r) => r.platform === 0 && r.encoding === 5)) throw new Error('cmap already has a (0, 5) subtable');
  const sub14 = buildFormat14Subtable(mappings);
  const headerLen = 4 + 8 * (n + 1);
  const oldHeaderLen = 4 + 8 * n;
  const body = cmap.data.subarray(oldHeaderLen); // 既存のサブテーブル群
  const sub14Offset = headerLen + pad4(body.length);
  const records = [...old.map((r) => ({ ...r, offset: r.offset - oldHeaderLen + headerLen })), { platform: 0, encoding: 5, offset: sub14Offset }].sort((a, b) => a.platform - b.platform || a.encoding - b.encoding);
  const newCmap = new Uint8Array(sub14Offset + sub14.length);
  const ndv = new DataView(newCmap.buffer);
  ndv.setUint16(0, cdv.getUint16(0));
  ndv.setUint16(2, n + 1);
  records.forEach((r, i) => {
    ndv.setUint16(4 + 8 * i, r.platform);
    ndv.setUint16(6 + 8 * i, r.encoding);
    ndv.setUint32(8 + 8 * i, r.offset);
  });
  newCmap.set(body, headerLen);
  newCmap.set(sub14, sub14Offset);
  cmap.data = newCmap;
  cmap.length = newCmap.length;

  // --- ファイルを組み直す (元のテーブルの並び順を保つ) ---
  const order = [...recs].sort((a, b) => a.offset - b.offset);
  const dirLen = 12 + 16 * numTables;
  let cursor = dirLen;
  for (const r of order) {
    r.offset = cursor;
    cursor += pad4(r.data.length);
  }
  const out = new Uint8Array(cursor);
  out.set(src.subarray(0, 12), 0); // sfnt ヘッダー (searchRange 等は numTables が変わらないのでそのまま)
  const odv = new DataView(out.buffer);
  const head = recs.find((r) => r.tag === 'head');
  for (const r of order) out.set(r.data, r.offset);
  if (head) odv.setUint32(head.offset + 8, 0); // checkSumAdjustment を 0 にして、各テーブルの和を数える
  recs.forEach((r, i) => {
    const d = 12 + 16 * i;
    for (let k = 0; k < 4; k++) out[d + k] = r.tag.charCodeAt(k);
    const sum = checksum(out, r.offset, r.data.length);
    odv.setUint32(d + 4, sum);
    odv.setUint32(d + 8, r.offset);
    odv.setUint32(d + 12, r.data.length);
  });
  if (head) odv.setUint32(head.offset + 8, (CHECKSUM_MAGIC - checksum(out, 0, out.length)) >>> 0);
  return out.buffer;
}
