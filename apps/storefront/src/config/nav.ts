/**
 * Curated top-level category slugs for the department strip and the home
 * department tiles (plan/40 sections 5.1 and 5.2). Order matters. Fixture/test
 * categories are intentionally absent: they stay reachable by URL and in the
 * "All" menu but never appear in the strip or on the home page.
 */
export const NAV_CATEGORY_SLUGS = [
  'electronics',
  'fashion',
  'home-kitchen',
  'sports-outdoors',
] as const satisfies readonly string[];

/**
 * Picks the curated roots that exist (and are active — the category feed only
 * returns active ones), in `NAV_CATEGORY_SLUGS` order.
 */
export function curatedRoots<T extends { slug: string }>(roots: readonly T[]): T[] {
  return NAV_CATEGORY_SLUGS.flatMap((slug) => roots.filter((r) => r.slug === slug));
}
