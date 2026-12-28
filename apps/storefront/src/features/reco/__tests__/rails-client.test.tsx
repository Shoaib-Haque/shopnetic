import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import commonMessages from '../../../../messages/en/common.json';
import catalogMessages from '../../../../messages/en/catalog.json';
import type { RecoCompareResponse } from '@shopnetic/contracts';

const { notifySaved, notifyError } = vi.hoisted(() => ({
  notifySaved: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@shopnetic/ui', async (importOriginal) => {
  const ui = await importOriginal<typeof import('@shopnetic/ui')>();
  return { ...ui, notify: { ...ui.notify, saved: notifySaved, error: notifyError } };
});

import { AISLE_CART_UPDATED_EVENT } from '@/features/redesign/components/aisle-quick-add';
import { ClientRecoRails } from '../components/client-reco-rails';
import { RailTracker, RAIL_SEEN_MS } from '../components/rail-tracker';
import { AddBothButton } from '../components/add-both-button';
import { CartSuggestions } from '../components/cart-suggestions';
import { CompareTable } from '../components/compare-table';
import { PdpViewTracker } from '../components/pdp-view-tracker';
import { noteRailClick, takeRailClick } from '../rail-click';
import { flush, pendingEventsForTest } from '../track';
import { card, rail } from './fixtures';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn<typeof fetch>();
const messages = { ...commonMessages, ...catalogMessages };
const wrap = (ui: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

/** IntersectionObserver stand-in: tests decide when the rail is on screen. */
let observed: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
class FakeObserver {
  constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
    observed.push(cb);
  }
  observe() {}
  disconnect() {}
  unobserve() {}
}
/** The carousel watches its size; nothing to report in jsdom. */
class NoopObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}
const showRail = (visible: boolean) =>
  act(() => {
    for (const cb of observed) cb([{ isIntersecting: visible }]);
  });

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
}
const four = [card(1), card(2), card(3), card(4)];

beforeEach(() => {
  // The carousel (embla) reads media queries; jsdom has none.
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
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  vi.stubGlobal('ResizeObserver', NoopObserver);
  observed = [];
  setOnline(true);
  notifySaved.mockReset();
  notifyError.mockReset();
  sessionStorage.clear();
  flush();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ClientRecoRails (RC3)', () => {
  it('shows each rail with its title values and cards, in order', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        data: {
          rails: [
            rail('more_from_seller', four, { titleParams: { seller: 'Shopnetic Retail' } }),
            rail('best_in_category', [card(5), card(6), card(7), card(8)], {
              titleParams: { category: { en: 'Speakers' } },
            }),
          ],
        },
      }),
    );
    wrap(<ClientRecoRails query={{ surface: 'pdp', productId: card(9).productId }} locale="en" />);
    expect(await screen.findByRole('heading', { name: 'More from Shopnetic Retail' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Best sellers in Speakers' })).toBeTruthy();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['More from Shopnetic Retail', 'Best sellers in Speakers']);
    expect(screen.getAllByText('Product 1').length).toBeGreaterThan(0);
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://localhost');
    expect(url.pathname).toBe('/api/reco/rails');
    expect(url.searchParams.get('surface')).toBe('pdp');
  });

  it('a failed, unreadable or empty answer renders nothing (no error box)', async () => {
    for (const answer of [
      new Response('{}', { status: 500 }),
      new Response('nope', { status: 200 }),
      json({ data: { rails: [] } }),
    ]) {
      fetchMock.mockResolvedValueOnce(answer);
      const { container, unmount } = wrap(
        <ClientRecoRails query={{ surface: 'empty' }} locale="en" skeleton />,
      );
      await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull());
      expect(container.textContent).toBe('');
      expect(screen.queryByRole('alert')).toBeNull();
      unmount();
    }
  });

  it('shows a skeleton while loading only when asked; offline makes no request', async () => {
    let release: (r: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((r) => (release = r)));
    const { container } = wrap(
      <ClientRecoRails query={{ surface: 'empty' }} locale="en" skeleton />,
    );
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    await act(async () => release(json({ data: { rails: [rail('popular_now', four)] } })));
    expect(await screen.findByRole('heading', { name: 'Popular right now' })).toBeTruthy();
    cleanup();

    setOnline(false);
    const offline = wrap(<ClientRecoRails query={{ surface: 'empty' }} locale="en" />);
    await waitFor(() => expect(offline.container.textContent).toBe(''));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('RailTracker (RC-T35)', () => {
  const products = four.map((p) => ({ productId: p.productId, slug: p.slug }));
  const tracked = () => (
    <RailTracker rail="also_bought" surface="pdp" products={products}>
      <a href="/en/p/product-2">Product 2</a>
    </RailTracker>
  );

  it('one impression after the rail is half visible for a second, not before', () => {
    vi.useFakeTimers();
    wrap(tracked());
    showRail(true);
    vi.advanceTimersByTime(RAIL_SEEN_MS - 100);
    showRail(false);
    vi.advanceTimersByTime(2000);
    expect(pendingEventsForTest()).toHaveLength(0);
    showRail(true);
    vi.advanceTimersByTime(RAIL_SEEN_MS);
    // Seen again later in the same page view: still one impression.
    showRail(false);
    showRail(true);
    vi.advanceTimersByTime(RAIL_SEEN_MS / 2);
    expect(pendingEventsForTest()).toEqual([
      {
        type: 'rail_impression',
        rail: 'also_bought',
        surface: 'pdp',
        productIds: products.map((p) => p.productId),
      },
    ]);
  });

  it('opening a card sends a click, and that product page counts as from the rail', () => {
    vi.useFakeTimers();
    wrap(tracked());
    fireEvent.click(screen.getByText('Product 2'));
    expect(pendingEventsForTest()).toContainEqual({
      type: 'rail_click',
      rail: 'also_bought',
      surface: 'pdp',
      productId: card(2).productId,
    });
    cleanup();
    flush();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    render(<PdpViewTracker productId={card(2).productId} />);
    vi.advanceTimersByTime(2100);
    expect(pendingEventsForTest()).toContainEqual({
      type: 'pdp_view',
      productId: card(2).productId,
      source: 'rail',
      rail: 'also_bought',
    });
  });
});

describe('takeRailClick', () => {
  it('is used once, only for that product and only for a minute', () => {
    noteRailClick(card(1).productId, 'more_from_seller');
    expect(takeRailClick(card(2).productId)).toBeNull();
    noteRailClick(card(1).productId, 'more_from_seller');
    expect(takeRailClick(card(1).productId)).toBe('more_from_seller');
    expect(takeRailClick(card(1).productId)).toBeNull();
    vi.useFakeTimers();
    noteRailClick(card(1).productId, 'more_from_seller');
    vi.advanceTimersByTime(61_000);
    expect(takeRailClick(card(1).productId)).toBeNull();
    sessionStorage.setItem('sn_reco_click', '{bad');
    expect(takeRailClick(card(1).productId)).toBeNull();
  });
});

describe('AddBothButton (RC-T32, F5)', () => {
  const offers = [card(1).buyBoxWinnerOfferId ?? '', card(2).buyBoxWinnerOfferId ?? ''] as const;
  const cartAnswer = () => json({ data: { groups: [], itemCount: 2, subtotalMinor: 0 } }, 201);

  it('a double click adds each item once and says so', async () => {
    fetchMock.mockImplementation(async () => cartAnswer());
    wrap(
      <AddBothButton
        offerIds={offers}
        partnerTitle="Product 2"
        totalMinor={3000}
        currency="USD"
        locale="en"
      />,
    );
    expect(screen.getByText('This item and Product 2')).toBeTruthy();
    expect(screen.getByText('Price for both: $30.00')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Add both to cart' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(notifySaved).toHaveBeenCalledWith('Both items are in your cart'));
    const adds = fetchMock.mock.calls.filter((c) => String(c[0]) === '/api/cart/items');
    expect(adds).toHaveLength(2);
    const bodies = adds.map((c) => JSON.parse(String(c[1]?.body)));
    expect(bodies).toEqual([
      { offerId: offers[0], qty: 1 },
      { offerId: offers[1], qty: 1 },
    ]);
  });

  it('one failure says one item was not added; offline sends nothing', async () => {
    fetchMock.mockResolvedValueOnce(cartAnswer()).mockResolvedValueOnce(json({}, 409));
    wrap(
      <AddBothButton
        offerIds={offers}
        partnerTitle="Product 2"
        totalMinor={3000}
        currency="USD"
        locale="en"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add both to cart' }));
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith(
        'One item could not be added. The other is in your cart.',
      ),
    );
    fetchMock.mockReset();
    setOnline(false);
    fireEvent.click(screen.getByRole('button', { name: 'Add both to cart' }));
    expect(notifyError).toHaveBeenLastCalledWith('You are offline. Connect to add items.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('CartSuggestions (RC-T34, B1)', () => {
  it('asks with the cart lines, adds once per click and reloads the cart', async () => {
    const onAdded = vi.fn();
    fetchMock.mockImplementation(async (input) =>
      String(input).startsWith('/api/reco/rails')
        ? json({ data: { rails: [rail('cart_also_like', four)] } })
        : json({}, 201),
    );
    wrap(
      <CartSuggestions
        variantIds={[card(9).variantId, card(8).variantId]}
        locale="en"
        onAdded={onAdded}
      />,
    );
    const buttons = await screen.findAllByRole('button', { name: /^Add to cart: / });
    expect(buttons).toHaveLength(4);
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://localhost');
    expect(url.searchParams.getAll('variantIds').sort()).toEqual(
      [card(9).variantId, card(8).variantId].sort(),
    );
    const first = screen.getByRole('button', { name: 'Add to cart: Product 1' });
    fireEvent.click(first);
    fireEvent.click(first);
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls.filter((c) => String(c[0]) === '/api/cart/items')).toHaveLength(1);
    expect(notifySaved).toHaveBeenCalledWith('Added to your cart');
  });

  it('in the redesign: colour tiles without a second button; an add on a tile reloads the cart', async () => {
    const onAdded = vi.fn();
    fetchMock.mockImplementation(async () =>
      json({ data: { rails: [rail('cart_also_like', four)] } }),
    );
    const { container, unmount } = wrap(
      <CartSuggestions variantIds={[card(9).variantId]} locale="en" onAdded={onAdded} aisles />,
    );
    await screen.findByRole('heading', { name: 'You may also like' });
    expect(container.querySelectorAll('.aisle-tile')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /^Add to cart: / })).toBeNull();
    window.dispatchEvent(new CustomEvent(AISLE_CART_UPDATED_EVENT));
    expect(onAdded).toHaveBeenCalledTimes(1);
    unmount();
    window.dispatchEvent(new CustomEvent(AISLE_CART_UPDATED_EVENT));
    expect(onAdded).toHaveBeenCalledTimes(1);
  });
});

describe('CompareTable (RC-T27)', () => {
  const table = (n: number): RecoCompareResponse => ({
    attributes: [{ optionTypeId: '0191c2b4-5a6e-7c3d-8e9a-000000000001', name: { en: 'Colour' } }],
    products: [card(1), card(2), card(3)].slice(0, n).map((product, i) => ({
      product,
      delivery: i === 0 ? { delivers: true, daysMin: 2, daysMax: 5 } : i === 1 ? 'instant' : null,
      values: i === 0 ? { '0191c2b4-5a6e-7c3d-8e9a-000000000001': [{ en: 'Black' }] } : {},
    })),
  });

  it('this product first, then the others with price, rating, delivery and attributes', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: table(3) }));
    wrap(<CompareTable productId={card(1).productId} locale="en" />);
    expect(await screen.findByRole('heading', { name: 'Compare with similar items' })).toBeTruthy();
    expect(screen.getAllByRole('columnheader')).toHaveLength(4);
    expect(screen.getByText('This item')).toBeTruthy();
    expect(screen.getByText('2–5 days')).toBeTruthy();
    expect(screen.getByText('Instant download')).toBeTruthy();
    expect(screen.getByText('Varies by address')).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: 'Colour' })).toBeTruthy();
    expect(screen.getByText('Black')).toBeTruthy();
    expect(screen.getByText('$10.00')).toBeTruthy();
  });

  it('with fewer than 2 products or a failure there is no table', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: table(1) }));
    const one = wrap(<CompareTable productId={card(1).productId} locale="en" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(one.container.querySelector('table')).toBeNull();
    cleanup();
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    const failed = wrap(<CompareTable productId={card(1).productId} locale="en" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(failed.container.querySelector('table')).toBeNull();
  });
});
