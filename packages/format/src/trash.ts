/**
 * 採用候補 (Variants)・ゴミ箱・フォールバック Undo の純関数。
 * Lean 4 `RhizochromaStateVerification` (SPEC §6.3) の直接の写しで、ストアはこれらの上に載る。
 * Lean の `deleted : Bool` は TypeScript では `deletedAt : number | null` (null = 有効) に対応する。
 */

export interface VariantLike {
  id: number;
  deletedAt: number | null;
}

export interface VariantBox<V extends VariantLike> {
  activeVariantId: number;
  variants: V[];
}

export const isLiveVariant = (v: VariantLike): boolean => v.deletedAt === null;

/** Lean: validActiveVariant — 採用中の候補が存在し、ゴミ箱に入っていない。 */
export function validActiveVariant<V extends VariantLike>(gb: VariantBox<V>): boolean {
  return gb.variants.some((v) => v.id === gb.activeVariantId && isLiveVariant(v));
}

/** Lean: firstActiveVariant? */
export function firstActiveVariant<V extends VariantLike>(xs: readonly V[]): V | undefined {
  return xs.find(isLiveVariant);
}

/** Lean: softDeleteVariantList — 指定 ID の候補だけをゴミ箱へ (すでにゴミ箱なら時刻は変えない)。 */
export function softDeleteVariantList<V extends VariantLike>(vid: number, xs: readonly V[], at: number): V[] {
  return xs.map((v) => (v.id === vid && isLiveVariant(v) ? { ...v, deletedAt: at } : v));
}

/**
 * Lean: softDeleteVariantSafe (定理25)。候補をゴミ箱へ移し、常に有効な採用候補が 1 つ以上ある状態を保つ。
 * - 有効な候補が残らなければ、補充用の空の候補 (fallback) を先頭に足して採用する。
 * - 採用中の候補を消したときは、残った最初の有効な候補へ切り替える。
 */
export function softDeleteVariantSafe<V extends VariantLike>(
  vid: number,
  fallback: V,
  gb: VariantBox<V>,
  at: number,
): VariantBox<V> {
  const variants = softDeleteVariantList(vid, gb.variants, at);
  const head = firstActiveVariant(variants);
  if (!head) return { activeVariantId: fallback.id, variants: [{ ...fallback, deletedAt: null }, ...variants] };
  return { activeVariantId: gb.activeVariantId === vid ? head.id : gb.activeVariantId, variants };
}

/** Lean: restoreVariantList / restoreVariant (定理26)。復元しても採用中の候補は変えない (非衝突復元)。 */
export function restoreVariantList<V extends VariantLike>(vid: number, xs: readonly V[]): V[] {
  return xs.map((v) => (v.id === vid ? { ...v, deletedAt: null } : v));
}
export function restoreVariant<V extends VariantLike>(vid: number, gb: VariantBox<V>): VariantBox<V> {
  return { ...gb, variants: restoreVariantList(vid, gb.variants) };
}

// ---- グリフ (文字) ----

export interface GlyphLike {
  key: string;
  isNotdef: boolean;
  deleted: boolean;
}

/** Lean: softDeleteOne — `.notdef` はゴミ箱にも入れられない (定理19)。 */
export function softDeleteOne<G extends GlyphLike>(tid: string, g: G): G {
  return g.key === tid && !g.isNotdef ? { ...g, deleted: true } : g;
}
/** Lean: restoreOne */
export function restoreOne<G extends GlyphLike>(tid: string, g: G): G {
  return g.key === tid ? { ...g, deleted: false } : g;
}
export function softDeleteList<G extends GlyphLike>(tid: string, xs: readonly G[]): G[] {
  return xs.map((g) => softDeleteOne(tid, g));
}
/** Lean: purgeGlyph — 完全削除。`.notdef` は消せない (定理20)。 */
export function purgeGlyph<G extends GlyphLike>(tid: string, xs: readonly G[]): G[] {
  return xs.filter((g) => !(g.key === tid && !g.isNotdef));
}
/** Lean: exportableGlyphs — ゴミ箱の文字は書き出さない (定理21)。 */
export function exportableGlyphs<G extends GlyphLike>(xs: readonly G[]): G[] {
  return xs.filter((g) => !g.deleted);
}

// ---- フォールバック Undo ----

/** Lean: popLast (定理22) — 末尾の要素と、それを除いた残りに分ける。空なら null。 */
export function popLast<T>(xs: readonly T[]): [T[], T] | null {
  if (xs.length === 0) return null;
  return [xs.slice(0, -1), xs[xs.length - 1]!];
}
