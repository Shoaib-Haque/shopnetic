import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { render as rtlRender, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/en/product/test-tee',
}));
import type { StorefrontProductDetail, StorefrontVariant } from '@shopnetic/contracts';
import catalogMessages from '../../../../messages/en/catalog.json';
import cartMessages from '../../../../messages/en/cart.json';
import { PdpBuyBox, SaleEndsLine, formatSaleEndDate } from './pdp-buy-box';
import { PdpSelectionProvider } from './pdp-selection';

const baseProduct: StorefrontProductDetail = {
  kind: 'physical',
  id: 'prod-1',
  slug: 'test-tee',
  titleI18n: { en: 'Test Tee' },
  descriptionI18n: { en: { type: 'doc', content: [] } },
  brandId: 'brand-1',
  brandName: 'Nike',
  brandSlug: 'nike',
  categoryId: 'cat-1',
  categoryName: { en: 'T-Shirts' },
  categorySlug: 't-shirts',
  categoryPath: ['fashion', 't-shirts'],
  basePriceMinor: 2000,
  currency: 'USD',
  ratingAvg: 0,
  ratingCount: 0,
  sizeCharts: [],
  fit: null,
  options: [],
  selectedVariantId: 'var-1',
  variants: [],
  media: [],
};

function render(
  variant: StorefrontVariant,
  kind: StorefrontProductDetail['kind'] = 'physical',
): string {
  const product: StorefrontProductDetail = {
    ...baseProduct,
    kind,
    variants: [variant],
    selectedVariantId: variant.id,
  };

  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale="en"
      timeZone="UTC"
      messages={{ ...catalogMessages, ...cartMessages }}
    >
      <PdpSelectionProvider product={product} locale="en" initialVariantId={variant.id}>
        <PdpBuyBox />
      </PdpSelectionProvider>
    </NextIntlClientProvider>,
  );
}

describe('PdpBuyBox', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  afterEach(() => {
    cleanup();
  });
  const activeSaleVariant: StorefrontVariant = {
    id: 'var-1',
    sku: 'TEE-BLK-M',
    comboSignature: 'var-1',
    status: 'active',
    optionValues: [],
    buyBoxOfferId: 'off-1',
    buyBoxPriceMinor: 1400,
    inStock: true,
    offers: [
      {
        id: 'off-1',
        variantId: 'var-1',
        sellerId: 'sel-1',
        sellerName: 'Apex Sellers',
        sellerSlug: 'apex-sellers',
        isSellerVerified: true,
        sellerRatingAvg: 0,
        sellerRatingCount: 0,
        priceMinor: 2000,
        salePriceMinor: 1400,
        campaign: null,
        saleEndsAt: '2026-11-25T12:00:00.000Z',
        currency: 'USD',
        condition: 'new',
        conditionNotes: null,
        handlingDays: 1,
        inStock: true,
        availableQuantity: 5,
      },
    ],
  };

  const regularPriceVariant: StorefrontVariant = {
    id: 'var-2',
    sku: 'TEE-BLK-L',
    comboSignature: 'var-2',
    status: 'active',
    optionValues: [],
    buyBoxOfferId: 'off-2',
    buyBoxPriceMinor: 2000,
    inStock: true,
    offers: [
      {
        id: 'off-2',
        variantId: 'var-2',
        sellerId: 'sel-1',
        sellerName: 'Apex Sellers',
        sellerSlug: 'apex-sellers',
        isSellerVerified: false,
        sellerRatingAvg: 0,
        sellerRatingCount: 0,
        priceMinor: 2000,
        salePriceMinor: null,
        campaign: null,
        saleEndsAt: null,
        currency: 'USD',
        condition: 'new',
        conditionNotes: null,
        handlingDays: 1,
        inStock: true,
        availableQuantity: 10,
      },
    ],
  };

  it('renders sale ends date when saleEndsAt is provided', () => {
    const html = render(activeSaleVariant);
    expect(html).toContain('Sale ends');
    expect(html).toContain('Nov 25, 2026');
    expect(html).toContain('Apex Sellers');
  });

  it('Sold by shows the seller rating, or "New seller" under 3 ratings (plan/43 BM-D6)', () => {
    expect(render(regularPriceVariant)).toContain('New seller');
    const offer = regularPriceVariant.offers[0]!;
    const rated = render({
      ...regularPriceVariant,
      offers: [{ ...offer, sellerRatingAvg: 4.56, sellerRatingCount: 128 }],
    });
    expect(rated).not.toContain('New seller');
    expect(rated).toContain('>4.6<');
    expect(rated).toContain('Seller rating 4.6 out of 5 from 128 ratings');
  });

  it('shows the campaign price, the struck own price and the badge, then "Sold out at deal price"', () => {
    const offer = activeSaleVariant.offers[0]!;
    const campaign = {
      name: '12.12 Sale',
      slug: '12-12-sale',
      type: 'event' as const,
      priceMinor: 1200,
      endsAt: '2026-12-13T00:00:00.000Z',
      soldOut: false,
      dealClaimedPct: 20,
    };
    const on = render({ ...activeSaleVariant, offers: [{ ...offer, campaign }] });
    expect(on).toContain('$12.00');
    expect(on).toContain('$14.00');
    expect(on).not.toContain('$20.00');
    expect(on).toContain('12.12 Sale');
    expect(on).toContain('href="/en/campaigns/12-12-sale"');
    expect(on).toContain('20% claimed');
    expect(on).not.toContain('Sale ends');
    const gone = render({
      ...activeSaleVariant,
      offers: [{ ...offer, campaign: { ...campaign, soldOut: true } }],
    });
    expect(gone).toContain('Sold out at deal price');
    expect(gone).toContain('$14.00');
    expect(gone).toContain('$20.00');
    expect(gone).not.toContain('$12.00');
    expect(gone).not.toContain('12.12 Sale');
  });

  it('plan/53 SD-T22: warranty row, seller return note after the platform rule, policies link', () => {
    const offer = regularPriceVariant.offers[0]!;
    expect(render(regularPriceVariant)).not.toContain('pdp-warranty');
    const html = render({
      ...regularPriceVariant,
      offers: [
        {
          ...offer,
          sellerPolicy: {
            handlingDays: 2,
            warrantyKind: 'months',
            warrantyMonths: 12,
            returnNote: 'Keep the box.',
            ownText: null,
            since: '2026-12-24T00:00:00.000Z',
          },
        },
      ],
    });
    expect(html).toContain('12 months seller warranty');
    expect(html).toContain('Note from the seller: Keep the box.');
    expect(html.indexOf('14-day returns')).toBeLessThan(html.indexOf('Note from the seller'));
    expect(html).toContain('href="/en/shop/apex-sellers#policies"');
  });

  it('does not render sale ends line when saleEndsAt is null', () => {
    const html = render(regularPriceVariant);
    expect(html).not.toContain('Sale ends');
    expect(html).toContain('Apex Sellers');
  });

  describe('keyboard focus after add to cart (WCAG 2.4.3)', () => {
    const uuidVariant: StorefrontVariant = {
      id: '019340f1-0000-7000-8000-000000000005',
      sku: 'TEE-BLK-M',
      comboSignature: '019340f1-0000-7000-8000-000000000005',
      status: 'active',
      optionValues: [],
      buyBoxOfferId: '019340f1-0000-7000-8000-000000000004',
      buyBoxPriceMinor: 1400,
      inStock: true,
      offers: [
        {
          id: '019340f1-0000-7000-8000-000000000004',
          variantId: '019340f1-0000-7000-8000-000000000005',
          sellerId: '019340f1-0000-7000-8000-000000000002',
          sellerName: 'Apex Sellers',
          sellerSlug: 'apex-sellers',
          isSellerVerified: true,
          sellerRatingAvg: 0,
          sellerRatingCount: 0,
          priceMinor: 2000,
          salePriceMinor: 1400,
          campaign: null,
          saleEndsAt: '2026-11-25T12:00:00.000Z',
          currency: 'USD',
          condition: 'new',
          conditionNotes: null,
          handlingDays: 1,
          inStock: true,
          availableQuantity: 5,
        },
      ],
    };

    const validCart = {
      id: '019340f1-0000-7000-8000-000000000001',
      currency: 'USD',
      itemCount: 1,
      sellerCount: 1,
      subtotalMinor: 1400,
      updatedAt: '2026-11-20T10:00:00.000Z',
      canCheckout: true,
      groups: [
        {
          sellerId: '019340f1-0000-7000-8000-000000000002',
          sellerName: 'Apex Sellers',
          subtotalMinor: 1400,
          itemCount: 1,
          items: [
            {
              id: '019340f1-0000-7000-8000-000000000003',
              offerId: '019340f1-0000-7000-8000-000000000004',
              variantId: '019340f1-0000-7000-8000-000000000005',
              sellerId: '019340f1-0000-7000-8000-000000000002',
              qty: 1,
              unitPriceMinor: 1400,
              addedPriceMinor: 1400,
              currency: 'USD',
              lineTotalMinor: 1400,
              snapshot: {
                productTitle: { en: 'Test Tee' },
                variantTitle: 'Medium',
                sku: 'TEE-BLK-M',
                mediaStorageKey: null,
                sellerName: 'Apex Sellers',
                condition: 'new',
              },
              isAvailable: true,
              availableStock: 5,
              minQty: 1,
              maxQty: 10,
              alerts: [],
              updatedAt: '2026-11-20T10:00:00.000Z',
            },
          ],
        },
      ],
      unavailableItems: [],
      unacknowledgedAlerts: [],
    };

    let fetchSpy: MockInstance<typeof fetch>;
    let resolveAdd: (res: Response) => void;

    beforeEach(() => {
      fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(() => new Promise<Response>((resolve) => (resolveAdd = resolve)));
    });

    afterEach(() => {
      fetchSpy.mockRestore();
      vi.restoreAllMocks();
    });

    const jsonResponse = (body: unknown, status: number) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    /** Presses Add to Cart; the request stays open until `resolveAdd`. */
    async function pressAdd(): Promise<HTMLElement> {
      rtlRender(
        <NextIntlClientProvider
          locale="en"
          timeZone="UTC"
          messages={{ ...catalogMessages, ...cartMessages }}
        >
          <PdpSelectionProvider
            product={{ ...baseProduct, variants: [uuidVariant], selectedVariantId: uuidVariant.id }}
            locale="en"
            initialVariantId={uuidVariant.id}
          >
            <PdpBuyBox />
            <button type="button">Elsewhere</button>
          </PdpSelectionProvider>
        </NextIntlClientProvider>,
      );
      const button = screen.getByRole('button', { name: /Add to cart/i });
      // A browser drops focus to <body> once the clicked button becomes disabled; jsdom keeps
      // it there, so the test leaves focus on <body> from the start.
      expect(document.activeElement).toBe(document.body);
      fireEvent.click(button);
      await waitFor(() => expect(button).toHaveProperty('disabled', true));
      return button;
    }

    async function openDrawer(): Promise<HTMLElement> {
      const button = await pressAdd();
      resolveAdd(jsonResponse({ data: validCart }, 200));
      await screen.findByRole('dialog');
      return button;
    }

    it('restores focus to the Add to Cart button when the mini-cart closes via Esc', async () => {
      const button = await openDrawer();

      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape' });

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(button);
      });
    });

    it('does not pull focus back when the mini-cart closes by following View Cart', async () => {
      const button = await openDrawer();
      const buttonFocus = vi.spyOn(button, 'focus');

      fireEvent.click(screen.getByRole('link', { name: /View Cart/i }));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await new Promise((resolve) => setTimeout(resolve, 20)); // Radix restores on a timeout
      expect(buttonFocus).not.toHaveBeenCalled();
    });

    it('restores focus to the Add to Cart button when the add fails', async () => {
      const button = await pressAdd();
      resolveAdd(jsonResponse({}, 500));

      await waitFor(() => expect(document.activeElement).toBe(button));
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('leaves focus alone when the add fails after the user moved it', async () => {
      const button = await pressAdd();
      const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
      elsewhere.focus();

      resolveAdd(jsonResponse({}, 500));

      await waitFor(() => expect(button).toHaveProperty('disabled', false));
      expect(document.activeElement).toBe(elsewhere);
    });
  });
});

describe('formatSaleEndDate', () => {
  it('formats dates identically in UTC regardless of local timezone boundaries (23:30 vs 00:30 UTC)', () => {
    // 23:30 UTC on Nov 20 -> must format as Nov 20, 2026 even in UTC+X timezones
    expect(formatSaleEndDate('2026-11-20T23:30:00.000Z', 'en')).toBe('Nov 20, 2026');

    // 00:30 UTC on Nov 21 -> must format as Nov 21, 2026 even in UTC-X timezones
    expect(formatSaleEndDate('2026-11-21T00:30:00.000Z', 'en')).toBe('Nov 21, 2026');
  });

  it('falls back to YYYY-MM-DD on invalid ISO string', () => {
    expect(formatSaleEndDate('invalid-date-string', 'en')).toBe('invalid-da');
  });
});

describe('SaleEndsLine', () => {
  const baseNow = Date.parse('2026-11-18T10:00:00.000Z');

  function renderLine(props: {
    saleEndsAt: string;
    now?: number;
    initialMounted?: boolean;
  }): string {
    return renderToStaticMarkup(
      <NextIntlClientProvider
        locale="en"
        timeZone="UTC"
        messages={{ ...catalogMessages, ...cartMessages }}
      >
        <SaleEndsLine locale="en" {...props} />
      </NextIntlClientProvider>,
    );
  }

  it('SSR first paint renders stable UTC date even when <48h away to prevent hydration mismatch', () => {
    // 10 hours away: on SSR (initialMounted: false), renders date
    const saleEndsAt = new Date(baseNow + 10 * 3600 * 1000).toISOString();
    const html = renderLine({ saleEndsAt, now: baseNow, initialMounted: false });
    expect(html).toContain('Sale ends');
    expect(html).not.toContain('Ends in');
  });

  it('client mounted: 47h away renders relative countdown with ICU plural', () => {
    // Exactly 47 hours away
    const saleEndsAt = new Date(baseNow + 47 * 3600 * 1000).toISOString();
    const html = renderLine({ saleEndsAt, now: baseNow, initialMounted: true });
    expect(html).toContain('Ends in 47h 0m');
    expect(html).not.toContain('Sale ends');
  });

  it('client mounted: 49h away renders formatted UTC date', () => {
    // 49 hours away (>= 48h): renders formatted date
    const saleEndsAt = new Date(baseNow + 49 * 3600 * 1000).toISOString();
    const html = renderLine({ saleEndsAt, now: baseNow, initialMounted: true });
    expect(html).toContain('Sale ends Nov 20, 2026');
    expect(html).not.toContain('Ends in');
  });

  it('client mounted: countdown hits 0 (or negative) -> line is hidden', () => {
    // Expired by 1 second
    const saleEndsAt = new Date(baseNow - 1000).toISOString();
    const html = renderLine({ saleEndsAt, now: baseNow, initialMounted: true });
    expect(html).toBe('');
  });

  it('client mounted: sub-hour countdown renders only minutes', () => {
    // 45 minutes away
    const saleEndsAt = new Date(baseNow + 45 * 60 * 1000).toISOString();
    const html = renderLine({ saleEndsAt, now: baseNow, initialMounted: true });
    expect(html).toContain('Ends in 45m');
    expect(html).not.toContain('0h');
  });
});

describe('PdpBuyBox return policy line (RT0)', () => {
  it('renders 14-day returns when changedMindReturnable is true', () => {
    const html = render({
      id: 'var-ret-1',
      sku: 'SKU-RET-1',
      comboSignature: 'var-ret-1',
      status: 'active',
      optionValues: [],
      buyBoxOfferId: 'off-ret-1',
      buyBoxPriceMinor: 2000,
      inStock: true,
      offers: [
        {
          id: 'off-ret-1',
          sellerId: 'sel-1',
          sellerName: 'Acme',
          sellerSlug: 'acme',
          isSellerVerified: true,
          sellerRatingAvg: 0,
          sellerRatingCount: 0,
          variantId: 'var-ret-1',
          priceMinor: 2000,
          salePriceMinor: null,
          campaign: null,
          saleEndsAt: null,
          currency: 'USD',
          condition: 'new',
          conditionNotes: null,
          handlingDays: 1,
          changedMindReturnable: true,
          inStock: true,
          availableQuantity: 5,
        },
      ],
    });
    expect(html).toContain('14-day returns');
    expect(html).not.toContain('Returns for faulty items only');
  });

  it('renders Returns for faulty items only when changedMindReturnable is false', () => {
    const html = render({
      id: 'var-ret-2',
      sku: 'SKU-RET-2',
      comboSignature: 'var-ret-2',
      status: 'active',
      optionValues: [],
      buyBoxOfferId: 'off-ret-2',
      buyBoxPriceMinor: 2000,
      inStock: true,
      offers: [
        {
          id: 'off-ret-2',
          sellerId: 'sel-1',
          sellerName: 'Acme',
          sellerSlug: 'acme',
          isSellerVerified: true,
          sellerRatingAvg: 0,
          sellerRatingCount: 0,
          variantId: 'var-ret-2',
          priceMinor: 2000,
          salePriceMinor: null,
          campaign: null,
          saleEndsAt: null,
          currency: 'USD',
          condition: 'new',
          conditionNotes: null,
          handlingDays: 1,
          changedMindReturnable: false,
          inStock: true,
          availableQuantity: 5,
        },
      ],
    });
    expect(html).toContain('Returns for faulty items only');
    expect(html).not.toContain('14-day returns');
  });
});

describe('PdpBuyBox digital product (plan/51 DG-T59)', () => {
  const variant: StorefrontVariant = {
    id: 'var-dg-1',
    sku: 'SKU-DG-1',
    comboSignature: 'var-dg-1',
    status: 'active',
    optionValues: [],
    buyBoxOfferId: 'off-dg-1',
    buyBoxPriceMinor: 1999,
    inStock: true,
    offers: [
      {
        id: 'off-dg-1',
        sellerId: 'sel-1',
        sellerName: 'Acme',
        sellerSlug: 'acme',
        isSellerVerified: true,
        sellerRatingAvg: 0,
        sellerRatingCount: 0,
        variantId: 'var-dg-1',
        priceMinor: 1999,
        salePriceMinor: null,
        campaign: null,
        saleEndsAt: null,
        currency: 'USD',
        condition: 'new',
        conditionNotes: null,
        handlingDays: 1,
        changedMindReturnable: false,
        inStock: true,
        availableQuantity: 999,
      },
    ],
  };

  it('a download shows instant delivery and the refund rule, not shipping or returns', () => {
    const html = render(variant, 'digital_file');
    expect(html).toContain('Instant download');
    expect(html).toContain('Instant, in My downloads once paid');
    expect(html).toContain('Refund if not used, within 14 days');
    expect(html).not.toContain('Ships within');
    expect(html).not.toContain('Returns for faulty items only');
    expect(html).not.toContain('Condition');
  });

  it('a licence key says so', () => {
    expect(render(variant, 'digital_key')).toContain('Licence key');
  });
});

describe('PdpBuyBox noOfferReason', () => {
  const noOfferBase: StorefrontVariant = {
    id: 'var-empty',
    sku: 'SKU-EMPTY',
    comboSignature: 'var-empty',
    status: 'active',
    optionValues: [],
    buyBoxOfferId: null,
    buyBoxPriceMinor: null,
    inStock: false,
    offers: [],
  };

  it('shows Currently unavailable when noOfferReason is out_of_stock', () => {
    const html = render({ ...noOfferBase, noOfferReason: 'out_of_stock' });
    expect(html).toContain('Currently unavailable');
    expect(html).not.toContain('No seller currently offers this option.');
  });

  it('shows download review message when noOfferReason is in_review', () => {
    const html = render({ ...noOfferBase, noOfferReason: 'in_review' }, 'digital_file');
    expect(html).toContain('This download cannot be bought yet. We are checking its files first.');
    expect(html).not.toContain('No seller currently offers this option.');
  });

  it('shows default noOffers message when noOfferReason is empty', () => {
    expect(render({ ...noOfferBase, noOfferReason: null })).toContain(
      'No seller currently offers this option.',
    );
    expect(render(noOfferBase)).toContain('No seller currently offers this option.');
  });
});
