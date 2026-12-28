import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type {
  StorefrontProductDetail,
  StorefrontProductOffer,
  ThreadListItem,
} from '@shopnetic/contracts';
import catalogMessages from '../../../messages/en/catalog.json';
import cartMessages from '../../../messages/en/cart.json';
import ordersMessages from '../../../messages/en/orders.json';
import { PdpBuyBox } from '../catalog/pdp/pdp-buy-box';
import { PdpSelectionProvider } from '../catalog/pdp/pdp-selection';
import { MessagesView } from './messages-view';

vi.mock('next/navigation', () => ({
  usePathname: () => '/en/product/tee',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

const offer1: StorefrontProductOffer = {
  id: '11111111-1111-4111-8111-111111111111',
  sellerId: '22222222-2222-4222-8222-222222222222',
  sellerName: 'Apex Shop',
  sellerSlug: 'apex-shop',
  isSellerVerified: true,
  sellerRatingAvg: 4.8,
  sellerRatingCount: 12,
  sellerReplyBucket: 'within_1h',
  variantId: '33333333-3333-4333-8333-333333333333',
  priceMinor: 2500,
  salePriceMinor: null,
  campaign: null,
  saleEndsAt: null,
  currency: 'USD',
  condition: 'new',
  conditionNotes: null,
  handlingDays: 1,
  inStock: true,
  availableQuantity: 5,
};

const offer2: StorefrontProductOffer = {
  ...offer1,
  id: '44444444-4444-4444-8444-444444444444',
  sellerId: '55555555-5555-4555-8555-555555555555',
  sellerName: 'Other Seller',
  sellerSlug: 'other-seller',
  sellerReplyBucket: 'within_few_hours',
  priceMinor: 2700,
};

const product: StorefrontProductDetail = {
  kind: 'physical',
  id: '66666666-6666-4666-8666-666666666666',
  slug: 'classic-cotton-tee',
  titleI18n: { en: 'Classic Cotton Tee' },
  descriptionI18n: { en: { type: 'doc', content: [] } },
  brandId: '77777777-7777-4777-8777-777777777777',
  brandName: 'Shopnetic',
  brandSlug: 'shopnetic',
  categoryId: '88888888-8888-4888-8888-888888888888',
  categoryName: { en: 'Tees' },
  categorySlug: 'tees',
  categoryPath: ['tees'],
  basePriceMinor: 2500,
  currency: 'USD',
  ratingAvg: 4.5,
  ratingCount: 3,
  sizeCharts: [],
  fit: null,
  options: [],
  selectedVariantId: offer1.variantId,
  media: [],
  variants: [
    {
      id: offer1.variantId,
      sku: 'TEE-1',
      comboSignature: 'default',
      status: 'active',
      optionValues: [],
      buyBoxOfferId: offer1.id,
      buyBoxPriceMinor: 2500,
      inStock: true,
      offers: [offer1, offer2],
    },
  ],
};

describe('MS2 Storefront PDP & blocked pre-sale UI', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders Message seller buttons and reply bucket text for buy box and other offer', () => {
    render(
      <NextIntlClientProvider
        locale="en"
        timeZone="UTC"
        messages={{ ...catalogMessages, ...cartMessages }}
      >
        <PdpSelectionProvider product={product} locale="en" initialVariantId={offer1.variantId}>
          <PdpBuyBox />
        </PdpSelectionProvider>
      </NextIntlClientProvider>,
    );

    const buttons = screen.getAllByRole('button', { name: 'Message seller' });
    expect(buttons.length).toBe(2);
    expect(screen.getByTestId('buybox-reply-bucket').textContent).toBe(
      'Usually replies within 1 hour',
    );
    expect(screen.getByText('Usually replies within a few hours')).toBeTruthy();
  });

  it('shows blocked state text and product card in pre-sale thread', async () => {
    const blockedThread: ThreadListItem = {
      id: '99999999-9999-4999-8999-999999999999',
      kind: 'pre_sale',
      buyerAccountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      sellerId: offer1.sellerId,
      subOrderId: null,
      orderNumber: null,
      otherPartyName: 'Apex Shop',
      product: null,
      lastMessageAt: '2026-12-15T09:00:00.000Z',
      lastMessagePreview: 'Product inquiry',
      unreadCount: 0,
      buyerMuted: false,
      lockedAt: null,
      lockedReason: null,
      blockedBySeller: true,
      updatedAt: '2026-12-15T09:00:00.000Z',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/messaging/threads')) {
          return new Response(
            JSON.stringify({ data: { items: [blockedThread], nextCursor: null, totalUnread: 0 } }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            data: {
              items: [
                {
                  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                  threadId: blockedThread.id,
                  senderKind: 'buyer',
                  senderAccountId: blockedThread.buyerAccountId,
                  body: null,
                  product: {
                    id: product.id,
                    slug: product.slug,
                    title: 'Classic Cotton Tee',
                    imageUrl: null,
                    priceMinor: 2500,
                    currency: 'USD',
                  },
                  returnRef: null,
                  systemKind: null,
                  attachments: [],
                  createdAt: '2026-12-15T09:00:00.000Z',
                },
              ],
              nextCursor: null,
              thread: blockedThread,
            },
          }),
          { status: 200 },
        );
      }),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={ordersMessages}>
        <MessagesView locale="en" initialThreadId={blockedThread.id} />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('thread-blocked-banner').textContent).toContain(
        "You can't message this seller.",
      );
      expect(screen.getByTestId('message-product-card').textContent).toContain(
        'Classic Cotton Tee',
      );
    });
  });
});
