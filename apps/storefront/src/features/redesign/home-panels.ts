import type {
  PublicHomeSlotsResponse,
  PublicSlotAisle,
  SearchDocument,
} from '@shopnetic/contracts';
import { slotHref } from '@/features/slots/slot-picture';
import { localized } from '@/lib/localized';
import { resolveAisleColor, type AisleColorToken } from './aisle-palette';
import type { AisleHallPanel } from './components/aisle-hall';

/** Five big panels on home (plan/54 SR-D10). */
export const HOME_PANEL_COUNT = 5;

/** The departments shown until staff fill the panels in Slots (SR-T11). */
export const STANDARD_PANELS: readonly { token: AisleColorToken; slug: string }[] = [
  { token: 'kitchen', slug: 'home-kitchen' },
  { token: 'tech', slug: 'electronics' },
  { token: 'home', slug: 'home-decor' },
  { token: 'sport', slug: 'sports-outdoors' },
  { token: 'style', slug: 'fashion' },
];

/** The fixed texts, already in the visitor's language. */
export interface HomePanelTexts {
  label: (token: AisleColorToken) => string;
  headline: (token: AisleColorToken) => string;
  tagline: (token: AisleColorToken) => string;
  shopDepartment: (name: string) => string;
  featured: string;
  featuredEvent: string;
  shopEvent: string;
}

interface HomePanelInput {
  locale: string;
  slots: Pick<PublicHomeSlotsResponse, 'hero' | 'aisles'> | null;
  /** Products for the standard panels. */
  products: readonly SearchDocument[];
  /** Slugs of the departments that exist. */
  departmentSlugs: ReadonlySet<string>;
  texts: HomePanelTexts;
}

type PanelPictures = Pick<AisleHallPanel, 'heroProduct' | 'secondaryImages'>;

function picturesOf(products: readonly SearchDocument[]): PanelPictures {
  const [main, ...small] = products;
  return {
    heroProduct: main
      ? {
          slug: main.slug,
          title: main.title,
          priceMinor: main.buyBoxPriceMinor ?? main.priceRangeMinor.min,
          currency: main.buyBoxCurrency || 'USD',
          imageUrl: main.primaryImageUrl,
        }
      : null,
    secondaryImages: small.flatMap((p) => p.primaryImageUrl ?? []),
  };
}

function staffPanel(aisle: PublicSlotAisle, { locale, texts }: HomePanelInput): AisleHallPanel {
  const { slug, name, colorToken } = aisle.department;
  const label = localized(name, locale, slug);
  const standard = STANDARD_PANELS.find((p) => p.slug === slug);
  return {
    key: aisle.id,
    token: resolveAisleColor({ colorToken, slug }),
    name: label,
    headline: localized(aisle.title, locale, label),
    ...(standard ? { tagline: texts.tagline(standard.token) } : {}),
    href: slotHref(locale, aisle.href),
    ctaLabel: texts.shopDepartment(label.toLowerCase()),
    ...picturesOf(aisle.products),
  };
}

/**
 * Up to three products per colour, none shown twice. Every panel gets its own department first; only
 * then do panels without products take what is left.
 */
function pickPerToken(
  products: readonly SearchDocument[],
  tokens: readonly AisleColorToken[],
  usedIds: Set<string>,
): Map<AisleColorToken, SearchDocument[]> {
  const take = (fits: (p: SearchDocument) => boolean): SearchDocument[] => {
    const picks = products
      .filter((p) => p.primaryImageUrl && !usedIds.has(p.productId) && fits(p))
      .slice(0, 3);
    for (const p of picks) usedIds.add(p.productId);
    return picks;
  };
  const picked = new Map(
    tokens.map((token) => [
      token,
      take((p) => resolveAisleColor({ categoryPath: p.categoryPath }) === token),
    ]),
  );
  for (const token of tokens) {
    if (picked.get(token)?.length === 0)
      picked.set(
        token,
        take(() => true),
      );
  }
  return picked;
}

/**
 * The home panels: what staff made in Slots first, then the standard departments that are not
 * among them. The first live hero banner takes over the first panel (SR-D8, SR-P11).
 */
export function buildHomePanels(input: HomePanelInput): AisleHallPanel[] {
  const { locale, slots, products, departmentSlugs, texts } = input;
  const staff = (slots?.aisles ?? []).slice(0, HOME_PANEL_COUNT);
  const taken = new Set(staff.map((a) => a.department.slug));
  const usedIds = new Set(staff.flatMap((a) => a.products.map((p) => p.productId)));

  const free = STANDARD_PANELS.filter((p) => !taken.has(p.slug)).slice(
    0,
    HOME_PANEL_COUNT - staff.length,
  );
  const picks = pickPerToken(
    products,
    free.map((p) => p.token),
    usedIds,
  );
  const standard = free.map(({ token, slug }): AisleHallPanel => {
    const label = texts.label(token);
    return {
      key: slug,
      token,
      name: label,
      headline: texts.headline(token),
      tagline: texts.tagline(token),
      href: departmentSlugs.has(slug) ? `/${locale}/c/${slug}` : `/${locale}/search`,
      ctaLabel: texts.shopDepartment(label.toLowerCase()),
      ...picturesOf(picks.get(token) ?? []),
    };
  });

  const panels = [...staff.map((a) => staffPanel(a, input)), ...standard];
  const banner = slots?.hero[0];
  const first = panels[0];
  if (banner && first) {
    panels[0] = {
      ...first,
      name: texts.featured,
      headline: localized(banner.title, locale, first.headline),
      href: slotHref(locale, banner.href),
      ctaLabel: texts.shopEvent,
      badge: texts.featuredEvent,
    };
  }
  return panels;
}
