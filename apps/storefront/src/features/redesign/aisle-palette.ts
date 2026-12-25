import type { ProductDepartment } from '@shopnetic/contracts';

/**
 * Department colour tokens for the "aisles" storefront redesign (plan/54 SR-P3, SR-T3, SR-T9).
 * Colours always belong to a top-level department and come strictly from this
 * fixed, WCAG AA contrast-verified palette — never raw hex strings in feature code.
 */
export type AisleColorToken = 'kitchen' | 'home' | 'tech' | 'sport' | 'style';

export const AISLE_COLORS: readonly AisleColorToken[] = [
  'kitchen',
  'home',
  'tech',
  'sport',
  'style',
] as const;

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

export function aisleClassName(token: AisleColorToken): string {
  return `a-${token}`;
}

/**
 * Picture box of a cart, checkout or order line. The classes only have an effect in the redesign
 * (`aisles.css`), so shared components may always set them.
 */
export function linePictureClass(department: ProductDepartment | null | undefined): string {
  if (!department) return 'aisle-line-pic';
  const token = resolveAisleColor({ colorToken: department.colorToken, slug: department.slug });
  return `aisle-line-pic ${aisleClassName(token)}`;
}

export function aisleShortLabel(token: AisleColorToken): string {
  switch (token) {
    case 'kitchen':
      return 'Kitchen';
    case 'home':
      return 'Home';
    case 'tech':
      return 'Tech';
    case 'sport':
      return 'Sport';
    case 'style':
      return 'Style';
  }
}
