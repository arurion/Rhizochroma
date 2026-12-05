/**
 * 書き順リストの純関数。Lean 4 モデル (SPEC §6 定理5〜8) の直接の写し。
 * ストア (store.ts) はこれらの上に履歴を載せる。
 */

/** Lean: uniqueIds */
export function uniqueIds(xs: readonly { id: number }[]): boolean {
  const seen = new Set<number>();
  for (const x of xs) {
    if (seen.has(x.id)) return false;
    seen.add(x.id);
  }
  return true;
}

/** Lean: deleteStrokeById (定理5/6)。指定 ID 以外は一切変更しない。 */
export function deleteStrokeById<T extends { id: number }>(xs: readonly T[], targetId: number): T[] {
  return xs.filter((x) => x.id !== targetId);
}

/** Lean: updateOptionsById (定理7)。ID 列・順序は不変。 */
export function updateOptionsById<T extends { id: number; options: O }, O>(
  xs: readonly T[],
  targetId: number,
  newOptions: O,
): T[] {
  return xs.map((x) => (x.id === targetId ? { ...x, options: newOptions } : x));
}

/** Lean: insertAt。範囲外の index は末尾に追加する。 */
export function insertAt<T>(index: number, value: T, xs: readonly T[]): T[] {
  const i = Math.min(Math.max(Math.trunc(index), 0), xs.length);
  return [...xs.slice(0, i), value, ...xs.slice(i)];
}

/** Lean: removeAt。範囲外なら null。 */
export function removeAt<T>(index: number, xs: readonly T[]): [T, T[]] | null {
  if (!Number.isInteger(index) || index < 0 || index >= xs.length) return null;
  return [xs[index]!, [...xs.slice(0, index), ...xs.slice(index + 1)]];
}
