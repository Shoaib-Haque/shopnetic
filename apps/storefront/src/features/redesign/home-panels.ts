import type {
  PublicHomeSlotsResponse,
  PublicSlotAisle,
  PublicSlotHeroSlide,
  SearchDocument,
} from '@shopnetic/contracts';
import { slideCountdown } from '@/features/slots/slide-countdown';
import { slotHref } from '@/features/slots/slot-picture';
import { localized } from '@/lib/localized';
import { resolveAisleColor, type AisleColorToken } from './aisle-palette';
import type { AisleHallPanel, AisleHallPicture } from './components/aisle-hall';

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
  explore: string;
}

interface HomePanelInput {
  locale: string;
  slots: Pick<PublicHomeSlotsResponse, 'hero' | 'aisles'> | null;
  /** Products for the standard panels. */
  products: readonly SearchDocument[];
  /** Names of the departments that exist, by slug. */
  departmentNames: ReadonlyMap<string, string>;
  /** Colours staff gave them, by slug (SR-T3). */
  departmentColors: ReadonlyMap<string, string>;
  texts: HomePanelTexts;
}

type PanelPictures = Pick<AisleHallPanel, 'heroProduct' | 'secondaryImages'>;

const isPhoto = (p: SearchDocument): boolean => p.primaryImageIsCutout === false;

const pictureOf = (p: SearchDocument): AisleHallPicture | null =>
  p.primaryImageUrl
    ? { url: p.primaryImageUrl, isPhoto: isPhoto(p), srcSet: p.primaryImageSrcSet }
    : null;

function picturesOf(products: readonly SearchDocument[]): PanelPictures {
  const [main, ...small] = products;
  return {
    heroProduct: main
      ? {
          slug: main.slug,
          title: main.title,
          priceMinor: main.buyBoxPriceMinor ?? main.priceRangeMinor.min,
          currency: main.buyBoxCurrency || 'USD',
          picture: pictureOf(main),
        }
      : null,
    secondaryImages: small.flatMap((p) => pictureOf(p) ?? []),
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
 * Up to three products per panel, none shown twice. A panel only shows its own department; one whose
 * department does not exist leads to all products, so it takes its colour's or what is left.
 */
function pickPerSlug(
  products: readonly SearchDocument[],
  panels: readonly { token: AisleColorToken; slug: string }[],
  departmentNames: ReadonlyMap<string, string>,
  usedIds: Set<string>,
): Map<string, SearchDocument[]> {
  const take = (fits: (p: SearchDocument) => boolean): SearchDocument[] => {
    const picks = products
      .filter((p) => p.primaryImageUrl && !usedIds.has(p.productId) && fits(p))
      // Products on white first: they stand on the panel's colour (SR-P2).
      .sort((a, b) => Number(isPhoto(a)) - Number(isPhoto(b)))
      .slice(0, 3);
    for (const p of picks) usedIds.add(p.productId);
    return picks;
  };
  const picked = new Map(
    panels.map(({ token, slug }) => [
      slug,
      take((p) =>
        departmentNames.has(slug)
          ? p.categoryPath[0] === slug
          : resolveAisleColor({ categoryPath: p.categoryPath }) === token,
      ),
    ]),
  );
  for (const { slug } of panels) {
    if (!departmentNames.has(slug) && picked.get(slug)?.length === 0)
      picked.set(
        slug,
        take(() => true),
      );
  }
  return picked;
}

type PanelBanner = PublicSlotHeroSlide & { panel: NonNullable<PublicSlotHeroSlide['panel']> };

/** The first banner with a colour and picture gets the panel; the rest show as strips (SR-P11). */
export function splitHeroBanners(hero: readonly PublicSlotHeroSlide[]): {
  panel: PanelBanner | null;
  strips: PublicSlotHeroSlide[];
} {
  const panel = hero.find((b): b is PanelBanner => b.panel !== null) ?? null;
  return { panel, strips: hero.filter((b) => b.id !== panel?.id) };
}

function bannerPanel(banner: PanelBanner, { locale, texts }: HomePanelInput): AisleHallPanel {
  const isEvent = banner.campaign !== null;
  const title = localized(banner.title, locale, texts.featured);
  return {
    key: banner.id,
    token: banner.panel.colorToken,
    name: title,
    headline: title,
    href: slotHref(locale, banner.href),
    ctaLabel: isEvent ? texts.shopEvent : texts.explore,
    ...(isEvent ? { badge: texts.featuredEvent } : {}),
    countdown: slideCountdown(banner.campaign),
    heroProduct: null,
    secondaryImages: [],
    campaignPicture: { url: banner.panel.imageUrl, isPhoto: banner.panel.isPhoto },
  };
}

/**
 * The home panels: what staff made in Slots first, then the standard departments that are not
 * among them. A hero banner with its own colour and picture is the first panel while it is on, in
 * place of the department of that colour, else of the first one (SR-D8, SR-T10).
 */
export function buildHomePanels(input: HomePanelInput): AisleHallPanel[] {
  const { locale, slots, products, departmentNames, departmentColors, texts } = input;
  const staff = (slots?.aisles ?? []).slice(0, HOME_PANEL_COUNT);
  const taken = new Set(staff.map((a) => a.department.slug));
  const usedIds = new Set(staff.flatMap((a) => a.products.map((p) => p.productId)));

  const free = STANDARD_PANELS.filter((p) => !taken.has(p.slug)).slice(
    0,
    HOME_PANEL_COUNT - staff.length,
  );
  const picks = pickPerSlug(products, free, departmentNames, usedIds);
  const standard = free.map(({ token, slug }): AisleHallPanel => {
    const label = departmentNames.get(slug) ?? texts.label(token);
    return {
      key: slug,
      token: resolveAisleColor({ colorToken: departmentColors.get(slug), slug }),
      name: label,
      headline: texts.headline(token),
      tagline: texts.tagline(token),
      href: departmentNames.has(slug) ? `/${locale}/c/${slug}` : `/${locale}/search`,
      ctaLabel: texts.shopDepartment(label.toLowerCase()),
      ...picturesOf(picks.get(slug) ?? []),
    };
  });

  const panels = [...staff.map((a) => staffPanel(a, input)), ...standard];
  const banner = splitHeroBanners(slots?.hero ?? []).panel;
  if (!banner) return panels;
  // Two panels of one colour side by side would look like one.
  const sameColor = panels.findIndex((p) => p.token === banner.panel.colorToken);
  const replaced = Math.max(sameColor, 0);
  return [bannerPanel(banner, input), ...panels.filter((_, i) => i !== replaced)];
}
