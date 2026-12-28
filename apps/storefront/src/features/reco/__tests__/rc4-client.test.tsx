import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import commonMessages from '../../../../messages/en/common.json';
import catalogMessages from '../../../../messages/en/catalog.json';
import type { SessionState } from '@/features/auth/session-store';

const session = vi.hoisted((): { state: SessionState } => ({ state: { status: 'anon' } }));
vi.mock('@/features/auth/session-store', () => ({ useSession: () => session.state }));

const { notifySaved, notifyError } = vi.hoisted(() => ({
  notifySaved: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@shopnetic/ui', async (importOriginal) => {
  const ui = await importOriginal<typeof import('@shopnetic/ui')>();
  return { ...ui, notify: { ...ui.notify, saved: notifySaved, error: notifyError } };
});

import { HomePersonalRails } from '../components/home-personal-rails';
import { OrdersBuyAgain } from '../components/orders-buy-again';
import { LineBuyAgainButton } from '../components/line-buy-again-button';
import { addOfferToCart } from '../cart-add';
import { card, rail } from './fixtures';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn<typeof fetch>();
const wrap = (ui: ReactNode) =>
  render(
    <NextIntlClientProvider
      locale="en"
      timeZone="UTC"
      messages={{ ...commonMessages, ...catalogMessages }}
    >
      {ui}
    </NextIntlClientProvider>,
  );
class NoopObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}
function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
}
const four = [card(1), card(2), card(3), card(4)];
const railsUrl = () => new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://localhost');
const OFFER = card(7).buyBoxWinnerOfferId ?? '';
/** An RFC-9457 error as the API sends it. */
const apiError = (code: string, status: number) =>
  json({ error: { type: 'about:blank', title: code, status, code, requestId: 'req-1' } }, status);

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
  vi.stubGlobal('IntersectionObserver', NoopObserver);
  vi.stubGlobal('ResizeObserver', NoopObserver);
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  setOnline(true);
  session.state = { status: 'anon' };
  notifySaved.mockReset();
  notifyError.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('HomePersonalRails (RC-T33, D1, D5)', () => {
  it('shows the personal rails in order in one band, leaving out curated products', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        data: {
          rails: [
            rail('recently_viewed', four),
            rail('popular_near_you', [card(5), card(6), card(7), card(8)], {
              titleParams: { state: 'CA' },
            }),
          ],
        },
      }),
    );
    const { container } = wrap(
      <HomePersonalRails locale="en" exclude={[card(9).productId, card(9).productId]} tonal />,
    );
    expect(await screen.findByRole('heading', { name: 'Recently viewed' })).toBeTruthy();
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual(['Recently viewed', 'Popular near you']);
    expect(container.querySelectorAll('section.bg-band')).toHaveLength(1);
    expect(railsUrl().searchParams.get('surface')).toBe('home');
    expect(railsUrl().searchParams.getAll('exclude')).toEqual([card(9).productId]);
  });

  it('no rails → no band at all; a guest sees no skeleton, a signed-in buyer does', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: { rails: [] } }));
    const guest = wrap(<HomePersonalRails locale="en" exclude={[]} tonal={false} />);
    expect(guest.container.querySelector('[aria-busy="true"]')).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(guest.container.querySelector('section')).toBeNull());
    expect(railsUrl().searchParams.has('exclude')).toBe(false);
    cleanup();

    session.state = {
      status: 'user',
      user: { id: card(1).productId, email: 'b@test.local', emailVerified: true },
    };
    fetchMock.mockReturnValueOnce(new Promise(() => {}));
    const buyer = wrap(<HomePersonalRails locale="en" exclude={[]} tonal={false} />);
    expect(buyer.container.querySelector('section [aria-busy="true"]')).not.toBeNull();
  });
});

describe('OrdersBuyAgain (RC-T30)', () => {
  it('asks for the orders surface and gives each card Add to cart', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: { rails: [rail('buy_again', four)] } }));
    wrap(<OrdersBuyAgain locale="en" />);
    expect(await screen.findByRole('heading', { name: 'Buy again' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Add to cart: / })).toHaveLength(4);
    expect(railsUrl().searchParams.get('surface')).toBe('orders');
  });

  it('in the redesign: colour tiles that add with their own button', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: { rails: [rail('buy_again', four)] } }));
    const { container } = wrap(<OrdersBuyAgain locale="en" aisles />);
    expect(await screen.findByRole('heading', { name: 'Buy again' })).toBeTruthy();
    expect(container.querySelectorAll('.aisle-tile')).toHaveLength(4);
    expect(container.querySelectorAll('.aisle-add')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /^Add to cart: / })).toBeNull();
  });
});

describe('LineBuyAgainButton (RC-T30, D3)', () => {
  it('a double click adds once and says so', async () => {
    fetchMock.mockImplementation(async () => json({}, 201));
    wrap(<LineBuyAgainButton offerId={OFFER} title="Socks" />);
    const button = screen.getByRole('button', { name: 'Buy again: Socks' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(notifySaved).toHaveBeenCalledWith('Added to your cart'));
    const adds = fetchMock.mock.calls.filter((c) => String(c[0]) === '/api/cart/items');
    expect(adds).toHaveLength(1);
    expect(JSON.parse(String(adds[0]?.[1]?.body))).toEqual({ offerId: OFFER, qty: 1 });
  });

  it('an offer no longer sold says so; other failures ask to try again; offline sends nothing', async () => {
    fetchMock.mockResolvedValueOnce(apiError('OFFER_NOT_FOUND', 404));
    wrap(<LineBuyAgainButton offerId={OFFER} title="Socks" />);
    fireEvent.click(screen.getByRole('button', { name: 'Buy again: Socks' }));
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith('This item is no longer available.'),
    );
    fetchMock.mockResolvedValueOnce(apiError('INTERNAL', 500));
    fireEvent.click(screen.getByRole('button', { name: 'Buy again: Socks' }));
    await waitFor(() =>
      expect(notifyError).toHaveBeenLastCalledWith(
        'Could not add this to your cart. Please try again.',
      ),
    );
    fetchMock.mockReset();
    setOnline(false);
    fireEvent.click(screen.getByRole('button', { name: 'Buy again: Socks' }));
    expect(notifyError).toHaveBeenLastCalledWith('You are offline. Connect to add items.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('addOfferToCart outcomes', () => {
  it('added, gone (404, out of stock, seller off) or failed', async () => {
    const err = apiError;
    fetchMock.mockResolvedValueOnce(json({}, 201));
    expect(await addOfferToCart(OFFER)).toBe('added');
    fetchMock.mockResolvedValueOnce(err('OFFER_NOT_FOUND', 404));
    expect(await addOfferToCart(OFFER)).toBe('gone');
    fetchMock.mockResolvedValueOnce(err('STOCK_INSUFFICIENT', 422));
    expect(await addOfferToCart(OFFER)).toBe('gone');
    fetchMock.mockResolvedValueOnce(err('SELLER_NOT_APPROVED', 403));
    expect(await addOfferToCart(OFFER)).toBe('gone');
    fetchMock.mockResolvedValueOnce(err('CONFLICT', 409));
    expect(await addOfferToCart(OFFER)).toBe('failed');
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    expect(await addOfferToCart(OFFER)).toBe('failed');
  });
});
