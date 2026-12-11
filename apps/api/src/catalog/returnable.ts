/**
 * Effective changed-mind returnability (plan/47 RT-T4):
 * - Category rule: nearest non-null `changedMindReturnable` up the ltree path (root default `true`).
 * - Offer rule: `offer.changedMindReturnable` (default `true`).
 * - Effective = categoryRule && offer.changedMindReturnable.
 */

export interface CategoryReturnableNode {
  changedMindReturnable: boolean | null;
}

/**
 * Resolves the category-level changed-mind returnability from a root-to-self ancestor chain.
 */
export function resolveCategoryChangedMindReturnable(
  categoryPathRootToSelf: readonly CategoryReturnableNode[],
): boolean {
  for (let i = categoryPathRootToSelf.length - 1; i >= 0; i--) {
    const val = categoryPathRootToSelf[i]?.changedMindReturnable;
    if (val !== null && val !== undefined) {
      return val;
    }
  }
  return true;
}

/**
 * Computes effective changed-mind returnability for a category ancestor chain and an offer.
 */
export function changedMindReturnable(
  categoryPathRootToSelf: readonly CategoryReturnableNode[],
  offer: { changedMindReturnable: boolean },
): boolean {
  return (
    resolveCategoryChangedMindReturnable(categoryPathRootToSelf) && offer.changedMindReturnable
  );
}
