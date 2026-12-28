// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  searchDocumentSchema,
  type PublicCategoryBanner,
  type PublicSlotHeroSlide,
  type SearchDocument,
} from '@shopnetic/contracts';
import catalog from '../../../messages/en/catalog.json';
import common from '../../../messages/en/common.json';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/en',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error('not found');
  },
  permanentRedirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
const messages = { ...catalog, ...common };
vi.mock('next-intl/server', () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async (arg: string | { namespace: string }) =>
    createTranslator({
      locale: 'en',
      messages,
      namespace: (typeof arg === 'string' ? arg : arg.namespace) as 'catalog',
    }),
}));
// Async server components do not render inside a client render; the order is what matters here.
vi.mock('@/features/catalog/components/product-rail', () => ({
  ProductRail: (p: { title: string; viewAllHref?: string; products: SearchDocument[] }) => (
    <section data-testid="rail" data-href={p.viewAllHref ?? ''}>
      {`${p.title}: ${p.products.map((x) => x.title).join(',')}`}
    </section>
  ),
}));
vi.mock('@/features/catalog/listing/facet-panel', () => ({ FacetPanel: () => null }));
vi.mock('@/features/catalog/listing/listing-chips', () => ({ ListingChips: () => null }));
vi.mock('@/features/catalog/listing/pagination', () => ({ Pagination: () => null }));
vi.mock('@/features/catalog/components/breadcrumbs', () => ({ Breadcrumbs: () => null }));
vi.mock('@/features/home/components/department-tiles', () => ({
  DepartmentTiles: () => null,
  fallbackTiles: () => [],
}));

const { default: HomePage } = await import('@/app/[locale]/(public)/page');
const { default: CategoryPage } = await import('@/app/[locale]/(public)/c/[...path]/page');
const { ListingResults } = await import('@/features/catalog/listing/listing-results');
const { parseListingParams } = await import('@/features/catalog/listing/params');
const { HomeHeroCarousel } = await import('./home-hero-carousel');
const { CategoryBanner } = await import('./category-banner');

const id = (n: number): string => `01a22c12-0000-7000-8000-${String(n).padStart(12, '0')}`;
const doc = (n: number, title = `Mug ${n}`): SearchDocument =>
  searchDocumentSchema.parse({
    id: `var_${n}`,
    variantId: id(n),
    productId: id(n),
    sku: 'x',
    slug: `mug-${n}`,
    titleI18n: { en: title },
    title,
    categoryId: id(99),
    priceRangeMinor: { min: 1000, max: 1000 },
    inStock: true,
    createdAt: 1,
    updatedAt: 1,
  });
const slide = (n: number, patch: Partial<PublicSlotHeroSlide> = {}): PublicSlotHeroSlide => ({
  id: id(n),
  title: { en: `Slide ${n}` },
  targetKind: 'url',
  href: `/c/slide-${n}`,
  imageUrl: `http://x/${n}.png`,
  imageMobileUrl: null,
  campaign: null,
  panel: null,
  ...patch,
});

type Answer = () => Response | Promise<Response>;
const ok =
  (data: unknown, headers: Record<string, string> = {}): Answer =>
  () =>
    new Response(JSON.stringify({ data }), { status: 200, headers });
const NOTHING: Answer = () => new Response('{}', { status: 500 });

const asked: { path: string; init: RequestInit | undefined }[] = [];
/** Answers by path; an abort of the request rejects like a real fetch. */
function api(answers: Record<string, Answer>): void {
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const path = url.replace(/^.*\/catalog\/v1\//, '');
    asked.push({ path, init });
    const key = Object.keys(answers).find((k) => path === k || path.startsWith(`${k}?`));
    const answer = (key && answers[key]) || NOTHING;
    return Promise.race([
      Promise.resolve().then(answer),
      new Promise<never>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'TimeoutError')));
      }),
    ]);
  });
}
const show = (ui: ReactElement) =>
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

const searchAnswer = (hits: SearchDocument[]): Answer =>
  ok({
    hits,
    totalHits: hits.length,
    page: 1,
    totalPages: 1,
    limit: 24,
    facets: { categories: [], brands: [], attributes: {}, priceStats: { min: 0, max: 0 } },
    zeroResults: hits.length === 0,
    suggestion: null,
  });

class Observer {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal('IntersectionObserver', Observer);
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('home page (CM-T46, CM-T49)', () => {
  const rails = { trending: [doc(1)], deals: [], newArrivals: [doc(2)] };
  const others = { 'merchandising/rails': ok(rails), categories: ok([]) };
  const home = async (slots: Answer): Promise<string> => {
    api({ ...others, 'slots/home': slots });
    const { container } = show(await HomePage({ params: Promise.resolve({ locale: 'en' }) }));
    const html = container.innerHTML;
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    return html;
  };

  it('looks the same without slots, and when slots fail, are malformed or slow', async () => {
    const today = await home(ok({ hero: [], rails: [] }));
    expect(today).toContain('/home/hero.webp');
    cleanup();
    for (const bad of [
      NOTHING,
      () => new Response('{"data":{"hero":[{"id":1}]}}', { status: 200 }),
      () => new Response('', { status: 200 }),
      () => Promise.reject(new TypeError('down')),
    ]) {
      expect(await home(bad)).toBe(today);
      cleanup();
    }
    const started = Date.now();
    expect(await home(() => new Promise<Response>(() => {}))).toBe(today);
    expect(Date.now() - started).toBeLessThan(3000);
  }, 10_000);

  it('shows the admin hero instead of today’s, and curated rails above the automatic ones', async () => {
    const html = await home(
      ok({
        hero: [slide(1), slide(2)],
        rails: [
          {
            id: id(7),
            title: { en: 'B' },
            targetKind: 'products',
            href: null,
            products: [doc(5), doc(4)],
          },
          {
            id: id(8),
            title: { en: 'A' },
            targetKind: 'category',
            href: '/c/home/mugs',
            products: [doc(6)],
          },
        ],
      }),
    );
    expect(html).not.toContain('/home/hero.webp');
    const shown = screen.getAllByTestId('rail');
    expect(shown.map((r) => r.textContent)).toEqual([
      'B: Mug 5,Mug 4',
      'A: Mug 6',
      expect.stringMatching(/: Mug 1$/),
      expect.stringMatching(/: Mug 2$/),
    ]);
    expect(shown.slice(0, 2).map((r) => r.dataset['href'])).toEqual(['', '/en/c/home/mugs']);
  });

  it('never uses slot data older than 60 seconds, and keeps the other caches', async () => {
    const stale = { date: new Date(Date.now() - 120_000).toUTCString() };
    let n = 0;
    await home(() => {
      n += 1;
      return n === 1
        ? ok({ hero: [slide(1, { title: { en: 'Old sale' } })], rails: [] }, stale)()
        : ok({ hero: [], rails: [] })();
    });
    expect(n).toBe(2);
    expect(screen.queryByText('Old sale')).toBeNull();
    const railsCall = asked.find((a) => a.path === 'merchandising/rails');
    expect(railsCall?.init).toMatchObject({ next: { revalidate: 300 } });

    cleanup();
    // The old copy is not used either when the fresh request fails.
    let m = 0;
    const html = await home(() => {
      m += 1;
      return m === 1 ? ok({ hero: [slide(1)], rails: [] }, stale)() : NOTHING();
    });
    expect(html).toContain('/home/hero.webp');
  });
});

describe('home hero (CM-T46)', () => {
  it('makes every slide one link with image, title and countdown', () => {
    show(
      <HomeHeroCarousel
        locale="en"
        slides={[
          slide(1, { imageMobileUrl: 'http://x/phone.png' }),
          slide(2, {
            href: '/campaigns/winter',
            targetKind: 'campaign',
            campaign: {
              slug: 'winter',
              type: 'flash',
              startsAt: '2020-01-01T00:00:00.000Z',
              endsAt: new Date(Date.now() + 3_600_000).toISOString(),
            },
          }),
          slide(3, { href: '/' }),
        ]}
      />,
    );
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/en/c/slide-1',
      '/en/campaigns/winter',
      '/en',
    ]);
    expect(links[0]?.querySelector('source')?.getAttribute('srcset')).toBe('http://x/phone.png');
    expect(links.map((l) => l.querySelectorAll('time').length)).toEqual([0, 1, 0]);
    expect(links.map((l) => l.querySelector('img')?.getAttribute('loading'))).toEqual([
      'eager',
      'lazy',
      'lazy',
    ]);
    expect(links[0]?.querySelector('img')?.getAttribute('fetchpriority')).toBe('high');
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Previous slide',
      'Next slide',
      'Slide 1 of 3',
      'Slide 2 of 3',
      'Slide 3 of 3',
    ]);
    expect(screen.getByRole('button', { current: true }).getAttribute('aria-label')).toBe(
      'Slide 1 of 3',
    );
  });

  it('has no controls with one slide', () => {
    show(<HomeHeroCarousel locale="en" slides={[slide(1)]} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('never moves by itself', () => {
    vi.useFakeTimers();
    show(<HomeHeroCarousel locale="en" slides={[slide(1), slide(2)]} />);
    vi.advanceTimersByTime(120_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(screen.getByRole('button', { current: true }).getAttribute('aria-label')).toBe(
      'Slide 1 of 2',
    );
  });
});

describe('category banner (CM-T47)', () => {
  const banner: PublicCategoryBanner = {
    id: id(1),
    title: { en: 'Mug week' },
    targetKind: 'url',
    href: '/c/mugs',
    imageUrl: 'http://x/1.png',
    imageMobileUrl: null,
    isSelfTarget: false,
  };
  const category = {
    id: id(50),
    slug: 'mugs',
    nameI18n: { en: 'Mugs' },
    parentId: null,
    path: null,
    position: 0,
  };
  const open = async (query: Record<string, string> = {}) => {
    api({ categories: ok([category]), 'slots/category/mugs': ok(banner) });
    show(
      await CategoryPage({
        params: Promise.resolve({ locale: 'en', path: ['mugs'] }),
        searchParams: Promise.resolve(query),
      }),
    );
  };

  it('is a link, or only a picture when it points to its own page', () => {
    const { rerender } = render(<CategoryBanner banner={banner} locale="en" />);
    expect(screen.getByRole('link', { name: 'Mug week' }).getAttribute('href')).toBe('/en/c/mugs');
    rerender(<CategoryBanner banner={{ ...banner, isSelfTarget: true }} locale="en" />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('img', { name: 'Mug week' })).toBeTruthy();
  });

  it.each([
    [{}, true],
    [{ page: '2' }, false],
    [{ brand: 'acme' }, false],
    [{ minPrice: '5' }, false],
    [{ inStockOnly: 'true' }, false],
    [{ q: 'mug' }, false],
  ])('on the category page with %o: %s', async (query, shown) => {
    await open(query);
    expect(screen.queryByRole('img', { name: 'Mug week' }) !== null).toBe(shown);
  });
});

describe('Featured row (CM-T48)', () => {
  const featured = { title: { en: 'Our picks' }, products: [doc(1, 'Pick 1'), doc(2, 'Pick 2')] };
  const results = async (
    query: Record<string, string>,
    answer = ok(featured),
    hits = [doc(1, 'Pick 1'), doc(9)],
  ) => {
    cleanup();
    asked.length = 0;
    api({ search: searchAnswer(hits), 'slots/featured': answer });
    const { container } = show(
      await ListingResults({
        locale: 'en',
        basePath: '/en/search',
        params: parseListingParams(query),
        scope: { kind: 'search' },
        categories: [],
      }),
    );
    return container;
  };
  const row = (): HTMLElement | null => screen.queryByRole('region', { name: 'Our picks' });
  const askedFor = (): string | undefined =>
    asked.find((a) => a.path.startsWith('slots/featured'))?.path;

  it('shows labelled cards above the results, which stay the same', async () => {
    // Everything in the results section except the row itself.
    const rest = (c: HTMLElement): string => {
      const section = c.querySelector('section');
      const own = section?.querySelector('section');
      own?.remove();
      return section?.innerHTML ?? '';
    };
    const plain = rest(await results({ q: 'mug' }, ok(null)));
    expect(plain).toContain('Pick 1');
    expect(plain).toContain('2');
    const copy = (await results({ q: 'mug' })).cloneNode(true);
    if (!(copy instanceof HTMLElement)) throw new Error('no element');
    expect(rest(copy)).toBe(plain);
    const region = row();
    if (!region) throw new Error('no row');
    expect(within(region).getByText('Featured')).toBeTruthy();
    expect(
      within(region)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['Pick 1', 'Pick 2']);
    // The search itself does not know about the row.
    expect(asked.find((a) => a.path.startsWith('search?'))?.path).not.toContain('featured');
  });

  it.each([
    [{ q: 'mug' }, 'slots/featured?q=mug'],
    [{ categoryPath: 'mugs' }, 'slots/featured?category=mugs'],
    [{ q: 'mug', categoryPath: 'mugs' }, 'slots/featured?q=mug&category=mugs'],
    [{}, undefined],
    [{ q: 'mug', page: '2' }, undefined],
    [{ q: 'mug', sortBy: 'newest' }, undefined],
    [{ q: 'mug', brand: 'acme' }, undefined],
    [{ q: 'mug', maxPrice: '9' }, undefined],
    [{ q: 'mug', inStockOnly: 'true' }, undefined],
  ])('%o asks for %s', async (query, path) => {
    await results(query);
    expect(askedFor()).toBe(path);
    expect(row() !== null).toBe(path !== undefined);
  });

  it('also shows without results, and disappears quietly when slots fail', async () => {
    await results({ q: 'mug' }, ok(featured), []);
    expect(row()).not.toBeNull();
    await results({ q: 'mug' }, NOTHING);
    expect(row()).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Mug 9')).toBeTruthy();
  });
});
