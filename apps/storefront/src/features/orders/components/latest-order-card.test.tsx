import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { OrderSummaryView } from '@shopnetic/contracts';
import commonMessages from '../../../../messages/en/common.json';
import orderMessages from '../../../../messages/en/orders.json';
import { LatestOrderCard } from './latest-order-card';

const messages = { ...commonMessages, ...orderMessages };

const order: OrderSummaryView = {
  id: '0193a000-0000-7000-8000-000000000001',
  orderNumber: 'SN-261201-ABC123',
  status: 'shipped',
  isBeingChecked: false,
  currency: 'USD',
  itemsSubtotalMinor: 5000,
  shippingTotalMinor: 499,
  taxTotalMinor: 0,
  grandTotalMinor: 5499,
  itemCount: 2,
  placedAt: '2026-12-01T10:00:00.000Z',
  sellerNames: ['Apex Sellers'],
  itemThumbnails: [],
  allDigital: false,
};

const listBody = (data: OrderSummaryView[]) =>
  JSON.stringify({ data, meta: { nextCursor: null, count: data.length } });

function renderCard() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <LatestOrderCard locale="en" />
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('LatestOrderCard', () => {
  it('shows the latest order with its status and a link to all orders', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(listBody([order])));
    vi.stubGlobal('fetch', fetchMock);
    renderCard();

    const link = await screen.findByRole('link', { name: 'Order SN-261201-ABC123' });
    expect(link.getAttribute('href')).toBe('/en/account/orders/SN-261201-ABC123');
    expect(screen.getByText('Shipped')).toBeTruthy();
    expect(screen.getByText(/\$54\.99/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View all orders' }).getAttribute('href')).toBe(
      '/en/account/orders',
    );
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/orders?limit=1');
    expect(screen.queryByText(/once checkout opens/)).toBeNull();
  });

  it('an all-digital order reads "Ready", never "Delivered" (DG-T3)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(
        async () => new Response(listBody([{ ...order, status: 'delivered', allDigital: true }])),
      ),
    );
    renderCard();

    expect(await screen.findByText('Ready')).toBeTruthy();
    expect(screen.queryByText('Delivered')).toBeNull();
  });

  it('says "No orders yet" with a shop link when there are none', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response(listBody([]))),
    );
    renderCard();

    expect(await screen.findByText('No orders yet.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Start shopping' }).getAttribute('href')).toBe(
      '/en/search',
    );
  });

  it('shows an error with a retry that loads again', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('{}', { status: 500 }))
      .mockResolvedValueOnce(new Response(listBody([order])));
    vi.stubGlobal('fetch', fetchMock);
    renderCard();

    expect(await screen.findByText("We couldn't load your orders.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Order SN-261201-ABC123' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
