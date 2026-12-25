import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { WishlistItemDto } from '@shopnetic/contracts';
import catalogMessages from '../../../messages/en/catalog.json';
import {
  __resetSessionStoreForTests,
  __setSessionForTests,
  markSignedOut,
} from '@/features/auth/session-store';
import { AisleWishlistHeart } from './components/aisle-wishlist-heart';
import { AisleWishlistView } from './components/aisle-wishlist-view';
import {
  WISHLIST_STORAGE_KEY,
  __resetWishlistForTests,
  type NewWishlistEntry,
} from './wishlist-store';

const TEE = '018f0000-0000-7000-8000-000000000001';
const LAMP = '018f0000-0000-7000-8000-000000000002';
const entry = (productId: string, title: string): NewWishlistEntry => ({
  productId,
  slug: title.toLowerCase(),
  title,
  imageUrl: null,
  priceMinor: 1999,
  currency: 'USD',
  aisle: 'style',
  inStock: true,
});
const TITLES: Record<string, string> = { [TEE]: 'Tee', [LAMP]: 'Lamp' };
const dto = (productId: string): WishlistItemDto => ({
  id: productId,
  productId,
  slug: 'x',
  title: TITLES[productId] ?? 'Other',
  imageUrl: null,
  priceMinor: 1699,
  priceFrom: true,
  currency: 'USD',
  inStock: true,
  removed: false,
  categoryPath: ['fashion'],
  createdAt: '2026-12-25T10:00:00.000Z',
});

/** A small wishlist server: `saved` is the account's list. */
function server(saved: string[]) {
  const calls: string[] = [];
  const control = { fail: false, saved };
  const reply = (data: unknown) => new Response(JSON.stringify({ data }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${input}`);
      if (control.fail) return new Response('{}', { status: 500 });
      const body: { productId?: string; productIds?: string[] } =
        typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      if (input === '/api/wishlist/merge') {
        const fresh = (body.productIds ?? []).filter((id) => !control.saved.includes(id));
        control.saved = [...fresh, ...control.saved];
        return reply({ added: fresh.length, overLimit: 0 });
      }
      if (input === '/api/wishlist/all') control.saved = [];
      else if (method === 'POST' && body.productId)
        control.saved = [body.productId, ...control.saved];
      else if (method === 'DELETE')
        control.saved = control.saved.filter((id) => !input.endsWith(id));
      else return reply({ items: control.saved.map(dto), count: control.saved.length });
      return reply({});
    }),
  );
  return { calls, control };
}

const user = (id: string) =>
  ({ status: 'user', user: { id, email: `${id}@shopnetic.test`, emailVerified: true } }) as const;
const stored = (): { owner: string | null; items: { productId: string }[] } =>
  JSON.parse(window.localStorage.getItem(WISHLIST_STORAGE_KEY) ?? '{"owner":null,"items":[]}');
const storedIds = () => stored().items.map((x) => x.productId);
const show = (view = false) =>
  render(
    <NextIntlClientProvider locale="en" messages={catalogMessages}>
      <AisleWishlistHeart entry={entry(TEE, 'Tee')} />
      {view ? <AisleWishlistView locale="en" /> : null}
    </NextIntlClientProvider>,
  );
const teeHeart = () => screen.getAllByRole('button', { name: /tee (to|from) wishlist/i })[0]!;
const pressed = () => teeHeart().getAttribute('aria-pressed');

beforeEach(() => {
  window.localStorage.clear();
  __resetSessionStoreForTests();
  __resetWishlistForTests();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Wishlist (plan/54 SR-D11, SR-T12)', () => {
  it('guest: saves and removes on the device, without the server', async () => {
    const { calls } = server([]);
    __setSessionForTests({ status: 'anon' });
    show();
    fireEvent.click(teeHeart());
    expect(pressed()).toBe('true');
    expect(stored()).toMatchObject({ owner: null, items: [{ productId: TEE }] });
    await act(async () => {});
    fireEvent.click(teeHeart());
    expect(pressed()).toBe('false');
    expect(calls).toEqual([]);
  });

  it('sign-in: guest items join the account and nothing is lost', async () => {
    const { control } = server([LAMP]);
    __setSessionForTests({ status: 'anon' });
    show();
    fireEvent.click(teeHeart());
    await act(async () => {});
    act(() => __setSessionForTests(user('acc-1')));
    await waitFor(() => expect(storedIds()).toEqual([TEE, LAMP]));
    expect(control.saved).toEqual([TEE, LAMP]);
    expect(stored().owner).toBe('acc-1');
  });

  it('sign-in when the server fails keeps the guest items, and "Try again" merges them', async () => {
    const { control } = server([LAMP]);
    __setSessionForTests({ status: 'anon' });
    show(true);
    fireEvent.click(teeHeart());
    await act(async () => {});
    control.fail = true;
    act(() => __setSessionForTests(user('acc-1')));
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn't load your wishlist/i);
    expect(screen.queryByText(/wishlist is empty/i)).toBeNull();
    expect(storedIds()).toEqual([TEE]);
    control.fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Saved items (2)');
    expect(control.saved).toEqual([TEE, LAMP]);
  });

  it('new device: hearts fill from the account without opening the wishlist page', async () => {
    server([TEE]);
    __setSessionForTests(user('acc-1'));
    show();
    await waitFor(() => expect(pressed()).toBe('true'));
  });

  it('sign-out removes the list from the device; another account never sees it', async () => {
    const { control } = server([TEE]);
    __setSessionForTests(user('acc-1'));
    show();
    await waitFor(() => expect(pressed()).toBe('true'));
    act(() => markSignedOut());
    await waitFor(() => expect(pressed()).toBe('false'));
    expect(storedIds()).toEqual([]);

    // Signed out elsewhere: the copy is still there when somebody else signs in.
    window.localStorage.setItem(
      WISHLIST_STORAGE_KEY,
      JSON.stringify({
        owner: 'acc-1',
        items: [{ ...entry(TEE, 'Tee'), addedAt: '2026-12-25T10:00:00.000Z' }],
      }),
    );
    cleanup();
    __resetWishlistForTests();
    control.saved = [];
    __setSessionForTests(user('acc-2'));
    show();
    await waitFor(() => expect(stored().owner).toBe('acc-2'));
    expect(control.saved).toEqual([]);
    expect(pressed()).toBe('false');
  });

  it('a heart tapped before the session is known is saved to the account', async () => {
    const { control } = server([LAMP]);
    __setSessionForTests({ status: 'loading' });
    show();
    fireEvent.click(teeHeart());
    act(() => __setSessionForTests(user('acc-1')));
    await waitFor(() => expect(control.saved).toEqual([TEE, LAMP]));
    await waitFor(() => expect(pressed()).toBe('true'));
  });

  it('a failed save turns the heart back', async () => {
    const { control } = server([]);
    __setSessionForTests(user('acc-1'));
    show();
    await waitFor(() => expect(stored().owner).toBe('acc-1'));
    await act(async () => {});
    control.fail = true;
    fireEvent.click(teeHeart());
    expect(pressed()).toBe('true');
    await waitFor(() => expect(pressed()).toBe('false'));
  });

  it('page: "From" price; "Clear all" is one request and comes back when it fails', async () => {
    const { calls, control } = server([TEE, LAMP]);
    __setSessionForTests(user('acc-1'));
    show(true);
    await screen.findByText('Saved items (2)');
    expect(screen.getAllByText('From')).toHaveLength(2);
    control.fail = true;
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await act(async () => {});
    await screen.findByText('Saved items (2)');
    control.fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await screen.findByText('Your wishlist is empty');
    expect(calls.filter((c) => c.startsWith('DELETE'))).toEqual([
      'DELETE /api/wishlist/all',
      'DELETE /api/wishlist/all',
    ]);
  });
});
