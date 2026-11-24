import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import cartMessages from '../../../../messages/en/cart.json';
import commonMessages from '../../../../messages/en/common.json';
import { CartView } from './cart-view';
import { notify } from '@shopnetic/ui';
import type { CartResponse } from '@shopnetic/contracts';

const messages = { ...commonMessages, ...cartMessages };

function wrap(ui: React.ReactElement) {
  return (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {ui}
    </NextIntlClientProvider>
  );
}

const ITEM_ID = '019340f1-0000-7000-8000-000000000003';
const SELLER_ID = '019340f1-0000-7000-8000-000000000002';

const mockCart: CartResponse = {
  id: '019340f1-0000-7000-8000-000000000001',
  currency: 'USD',
  itemCount: 1,
  sellerCount: 1,
  subtotalMinor: 1999,
  updatedAt: '2026-11-20T10:00:00.000Z',
  canCheckout: true,
  groups: [
    {
      sellerId: SELLER_ID,
      sellerName: 'Acme Store',
      subtotalMinor: 1999,
      itemCount: 1,
      items: [
        {
          id: ITEM_ID,
          offerId: '019340f1-0000-7000-8000-000000000004',
          variantId: '019340f1-0000-7000-8000-000000000005',
          sellerId: SELLER_ID,
          qty: 1,
          unitPriceMinor: 1999,
          addedPriceMinor: 1999,
          currency: 'USD',
          lineTotalMinor: 1999,
          snapshot: {
            productTitle: { en: 'Organic Cotton T-Shirt' },
            variantTitle: 'Navy / Large',
            sku: 'TS-NVY-L',
            mediaStorageKey: null,
            sellerName: 'Acme Store',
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

describe('CartView Optimistic Updates and Edge Cases', () => {
  let fetchSpy: MockInstance<typeof globalThis.fetch>;

  beforeEach(() => {
    vi.clearAllMocks();
    fetchSpy = vi.spyOn(globalThis, 'fetch');
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    window.dispatchEvent(new Event('online'));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    fetchSpy.mockRestore();
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    window.dispatchEvent(new Event('online'));
  });

  it('A1: rolls back optimistic override and notifies with offline message when going offline inside debounce', async () => {
    fetchSpy.mockImplementation((url: RequestInfo | URL) => {
      if (typeof url === 'string' && url.endsWith('/api/cart')) {
        return Promise.resolve(new Response(JSON.stringify({ data: mockCart }), { status: 200 }));
      }
      if (typeof url === 'string' && url.endsWith('/api/cart/saved-items')) {
        return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });

    const errorSpy = vi.spyOn(notify, 'error');

    render(wrap(<CartView locale="en" />));

    // Wait for initial cart load
    await waitFor(() => {
      expect(screen.getAllByText('Organic Cotton T-Shirt').length).toBeGreaterThan(0);
    });

    vi.useFakeTimers();
    // User clicks plus while online (debounce timer starts)
    const plus = screen.getAllByRole('button', { name: 'Increase quantity' })[0]!;
    fireEvent.click(plus);

    // Connection drops inside the 400ms debounce window
    act(() => {
      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
      window.dispatchEvent(new Event('offline'));
    });

    // Debounce timer fires while now offline
    act(() => {
      vi.advanceTimersByTime(400);
    });
    vi.useRealTimers();

    // Should call error notification and roll back override to quantity 1
    expect(errorSpy).toHaveBeenCalled();
    expect(screen.getByLabelText('Quantity: 1')).toBeDefined();
  });

  it('A2 / H1: clears override when server clamps quantity so UI displays server clamped quantity', async () => {
    // Initial load: 1 in cart
    fetchSpy.mockImplementation((url: RequestInfo | URL, init?: RequestInit) => {
      if (typeof url === 'string' && url.endsWith('/api/cart')) {
        return Promise.resolve(new Response(JSON.stringify({ data: mockCart }), { status: 200 }));
      }
      if (typeof url === 'string' && url.endsWith('/api/cart/saved-items')) {
        return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
      }
      if (
        typeof url === 'string' &&
        url.includes(`/api/cart/items/${ITEM_ID}`) &&
        init?.method === 'PATCH'
      ) {
        // User requested 4, but server clamps to 2 due to stock limit
        const clampedCart: CartResponse = {
          ...mockCart,
          subtotalMinor: 3998,
          itemCount: 2,
          groups: [
            {
              ...mockCart.groups[0]!,
              subtotalMinor: 3998,
              itemCount: 2,
              items: [
                {
                  ...mockCart.groups[0]!.items[0]!,
                  qty: 2, // clamped by server!
                  lineTotalMinor: 3998,
                  updatedAt: '2026-11-20T10:00:01.000Z',
                },
              ],
            },
          ],
        };
        return Promise.resolve(
          new Response(JSON.stringify({ data: clampedCart }), { status: 200 }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });

    render(wrap(<CartView locale="en" />));

    await waitFor(() => {
      expect(screen.getAllByText('Organic Cotton T-Shirt').length).toBeGreaterThan(0);
    });

    vi.useFakeTimers();
    const plus = screen.getAllByRole('button', { name: 'Increase quantity' })[0]!;
    // User clicks + three times: 1 -> 2 -> 3 -> 4
    fireEvent.click(plus);
    fireEvent.click(plus);
    fireEvent.click(plus);

    // Optimistic override preview reflects 4 before server responds
    expect(screen.getByLabelText('Quantity: 4')).toBeDefined();

    // Debounce fires and sends PATCH requesting 4
    act(() => {
      vi.advanceTimersByTime(400);
    });
    vi.useRealTimers();

    // PATCH returned clamped qty = 2.
    // Override 4 must be cleared because currentOverride matches requestedQty (4).
    // The UI must truthfully display server clamped qty = 2, not stale requested 4.
    await waitFor(() => {
      expect(screen.getByLabelText('Quantity: 2')).toBeDefined();
    });
    expect(screen.queryByLabelText('Quantity: 4')).toBeNull();
  });

  it('M1: uses fresh updatedAt from latestUpdatedAtRef on subsequent quantity updates', async () => {
    let patchCount = 0;
    const sentBodies: Array<{ qty: number; expectedUpdatedAt: string }> = [];
    let resolvePatch1!: (res: Response) => void;
    const patch1Promise = new Promise<Response>((resolve) => {
      resolvePatch1 = resolve;
    });

    fetchSpy.mockImplementation((url: RequestInfo | URL, init?: RequestInit) => {
      if (typeof url === 'string' && url.endsWith('/api/cart')) {
        return Promise.resolve(new Response(JSON.stringify({ data: mockCart }), { status: 200 }));
      }
      if (typeof url === 'string' && url.endsWith('/api/cart/saved-items')) {
        return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
      }
      if (
        typeof url === 'string' &&
        url.includes(`/api/cart/items/${ITEM_ID}`) &&
        init?.method === 'PATCH'
      ) {
        patchCount++;
        const body = JSON.parse(init.body as string) as { qty: number; expectedUpdatedAt: string };
        sentBodies.push(body);

        if (patchCount === 1) {
          // Hold the first PATCH open so second debounce fires with stale line value
          return patch1Promise;
        }

        const updatedCart2: CartResponse = {
          ...mockCart,
          groups: [
            {
              ...mockCart.groups[0]!,
              items: [
                {
                  ...mockCart.groups[0]!.items[0]!,
                  qty: body.qty,
                  updatedAt: '2026-11-20T10:00:10.000Z',
                },
              ],
            },
          ],
        };
        return Promise.resolve(
          new Response(JSON.stringify({ data: updatedCart2 }), { status: 200 }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });

    render(wrap(<CartView locale="en" />));

    await waitFor(() => {
      expect(screen.getAllByText('Organic Cotton T-Shirt').length).toBeGreaterThan(0);
    });

    vi.useFakeTimers();
    const plus = screen.getAllByRole('button', { name: 'Increase quantity' })[0]!;

    // First update: 1 -> 2
    fireEvent.click(plus);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    // First PATCH is now in flight
    expect(patchCount).toBe(1);
    expect(sentBodies[0]?.expectedUpdatedAt).toBe('2026-11-20T10:00:00.000Z');

    // While PATCH 1 is held open, user clicks again: 2 -> 3
    fireEvent.click(plus);
    // Debounce fires while PATCH 1 is still open; CartLineItem sends stale line value
    act(() => {
      vi.advanceTimersByTime(400);
    });

    // Now resolve PATCH 1 with new updatedAt ('2026-11-20T10:00:05.000Z')
    const updatedCart1: CartResponse = {
      ...mockCart,
      groups: [
        {
          ...mockCart.groups[0]!,
          items: [
            {
              ...mockCart.groups[0]!.items[0]!,
              qty: 2,
              updatedAt: '2026-11-20T10:00:05.000Z',
            },
          ],
        },
      ],
    };
    resolvePatch1(new Response(JSON.stringify({ data: updatedCart1 }), { status: 200 }));
    vi.useRealTimers();

    await waitFor(() => {
      expect(patchCount).toBe(2);
    });

    // The second PATCH must have sent the fresh updatedAt ('2026-11-20T10:00:05.000Z')
    // stored in latestUpdatedAtRef, avoiding 409 Conflict.
    expect(sentBodies[1]?.expectedUpdatedAt).toBe('2026-11-20T10:00:05.000Z');
  });

  it('16.24: rolls back optimistic override and notifies error toast when PATCH returns 500', async () => {
    fetchSpy.mockImplementation((url: RequestInfo | URL, init?: RequestInit) => {
      if (typeof url === 'string' && url.endsWith('/api/cart')) {
        return Promise.resolve(new Response(JSON.stringify({ data: mockCart }), { status: 200 }));
      }
      if (typeof url === 'string' && url.endsWith('/api/cart/saved-items')) {
        return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
      }
      if (
        typeof url === 'string' &&
        url.includes(`/api/cart/items/${ITEM_ID}`) &&
        init?.method === 'PATCH'
      ) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: { message: 'Server error' } }), { status: 500 }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });

    const errorSpy = vi.spyOn(notify, 'error');

    render(wrap(<CartView locale="en" />));

    await waitFor(() => {
      expect(screen.getAllByText('Organic Cotton T-Shirt').length).toBeGreaterThan(0);
    });

    vi.useFakeTimers();
    const plus = screen.getAllByRole('button', { name: 'Increase quantity' })[0]!;
    fireEvent.click(plus);

    // Optimistic override set to 2
    expect(screen.getByLabelText('Quantity: 2')).toBeDefined();

    // Debounce fires
    act(() => {
      vi.advanceTimersByTime(400);
    });
    vi.useRealTimers();

    // After 500 error, override is cleared and rolls back to quantity 1
    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalled();
      expect(screen.getByLabelText('Quantity: 1')).toBeDefined();
    });
    expect(screen.queryByLabelText('Quantity: 2')).toBeNull();
  });

  it('A3 / L2: does not optimistically hide the last active line on save-for-later to prevent empty cart flash', async () => {
    fetchSpy.mockImplementation((url: RequestInfo | URL, init?: RequestInit) => {
      if (typeof url === 'string' && url.endsWith('/api/cart')) {
        return Promise.resolve(new Response(JSON.stringify({ data: mockCart }), { status: 200 }));
      }
      if (typeof url === 'string' && url.endsWith('/api/cart/saved-items')) {
        return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
      }
      if (
        typeof url === 'string' &&
        url.includes(`/api/cart/save-for-later/${ITEM_ID}`) &&
        init?.method === 'POST'
      ) {
        return new Promise((resolve) => {
          setTimeout(() => {
            resolve(new Response(JSON.stringify({ success: true }), { status: 200 }));
          }, 50);
        });
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });

    render(wrap(<CartView locale="en" />));

    await waitFor(() => {
      expect(screen.getAllByText('Organic Cotton T-Shirt').length).toBeGreaterThan(0);
    });

    const saveBtn = screen.getAllByRole('button', { name: /Save for later/i })[0]!;
    fireEvent.click(saveBtn);

    // Because this is the ONLY item in cart, it must NOT be hidden optimistically
    // (which would flash the empty cart state before the response arrives)
    expect(screen.getAllByText('Organic Cotton T-Shirt').length).toBeGreaterThan(0);
    expect(screen.queryByText('Your cart is empty')).toBeNull();

    // Wait for the save-for-later POST to complete
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining(`/api/cart/save-for-later/${ITEM_ID}`),
        expect.anything(),
      );
    });
  });
});
