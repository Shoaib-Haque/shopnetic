import { aisleColorTokenSchema, type AisleColorTokenDto } from './wishlist.js';

/**
 * Department colour tokens for the "aisles" storefront redesign (plan/54 SR-P3, SR-T3, SR-T9).
 * Colours always belong to a top-level department and come strictly from this
 * fixed, WCAG AA contrast-verified palette — never raw hex strings in feature code.
 */
export type AisleColorToken = AisleColorTokenDto;

export const AISLE_COLORS: readonly AisleColorToken[] = aisleColorTokenSchema.options;

/** The light palette of the storefront's `aisles.css`, for a tile drawn in another app (SR-P12). */
export const AISLE_COLOR_HEX: Readonly<Record<AisleColorToken, string>> = {
  kitchen: '#ffcf3f',
  home: '#8fd6b3',
  tech: '#9bd0f4',
  sport: '#ff9166',
  style: '#f8b5cb',
};

const SLUG_TO_AISLE: Readonly<Record<string, AisleColorToken>> = {
  // Primary root departments in Shopnetic
  'home-kitchen': 'kitchen',
  kitchen: 'kitchen',
  cookware: 'kitchen',
  pantry: 'kitchen',
  'beauty-care': 'home',
  furniture: 'home',
  'home-decor': 'home',
  home: 'home',
  electronics: 'tech',
  tech: 'tech',
  phones: 'tech',
  laptops: 'tech',
  tablets: 'tech',
  'mobile-accessories': 'tech',
  'sports-outdoors': 'sport',
  sport: 'sport',
  fitness: 'sport',
  automotive: 'sport',
  fashion: 'style',
  style: 'style',
  'mens-clothing': 'style',
  'womens-clothing': 'style',
  shoes: 'style',
  watches: 'style',
  bags: 'style',
  jewelry: 'style',
  sunglasses: 'style',
  dresses: 'style',
  't-shirts': 'style',
  tops: 'style',
};

const VALID_TOKENS = new Set<string>(AISLE_COLORS);

function hashToIndex(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i += 1) {
    h = (h * 31 + input.charCodeAt(i)) >>> 0;
  }
  return h % AISLE_COLORS.length;
}

function isAisleColorToken(value: string): value is AisleColorToken {
  return VALID_TOKENS.has(value);
}

/**
 * Resolves the palette token for a department, subcategory path, or explicit DB color token.
 */
export function resolveAisleColor(options: {
  colorToken?: string | null | undefined;
  categoryPath?: readonly string[] | string | null | undefined;
  slug?: string | null | undefined;
  fallbackIndex?: number | undefined;
}): AisleColorToken {
  if (options.colorToken && isAisleColorToken(options.colorToken)) {
    return options.colorToken;
  }

  const segments: string[] = [];
  if (Array.isArray(options.categoryPath)) {
    segments.push(...options.categoryPath);
  } else if (typeof options.categoryPath === 'string' && options.categoryPath.trim().length > 0) {
    segments.push(...options.categoryPath.split(/[./]/).filter(Boolean));
  }
  if (options.slug) segments.push(options.slug);

  // Check root-first so subcategories inherit their parent department colour (SR-P3)
  for (const seg of segments) {
    const normalized = seg.toLowerCase().trim();
    const mapped = SLUG_TO_AISLE[normalized];
    if (mapped) return mapped;
  }

  // Keyword fallback for newly created categories
  const joined = segments.join(' ').toLowerCase();
  if (/(kitchen|cook|bake|coffee|pantry|food|grocery)/.test(joined)) return 'kitchen';
  if (/(home|living|decor|lamp|chair|sofa|bed|bath|garden|plant|furniture)/.test(joined)) {
    return 'home';
  }
  if (/(tech|electr|phone|laptop|tablet|audio|headphone|camera|computer|tv|smart)/.test(joined)) {
    return 'tech';
  }
  if (/(sport|outdoor|fit|gym|bike|camp|run|auto|motor)/.test(joined)) return 'sport';
  if (/(fashion|style|cloth|wear|shoe|bag|watch|jewel|dress|shirt|beauty|frag)/.test(joined)) {
    return 'style';
  }

  if (typeof options.fallbackIndex === 'number' && Number.isFinite(options.fallbackIndex)) {
    return AISLE_COLORS[Math.abs(options.fallbackIndex) % AISLE_COLORS.length]!;
  }
  if (segments.length > 0) {
    return AISLE_COLORS[hashToIndex(segments[0]!)]!;
  }
  return 'kitchen';
}
