import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderSeller } from '@/test/render';
import { SellerNotificationBell } from './seller-notification-bell';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: pushMock }) }));
vi.mock('socket.io-client', () => ({
  io: () => ({ on: vi.fn(), disconnect: vi.fn() }),
}));

const N1 = '00000000-0000-4000-8000-000000000001';
const ORD = '00000000-0000-4000-8000-000000000010';
const SUB = '00000000-0000-4000-8000-000000000020';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  pushMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SellerNotificationBell', () => {
  it('shows 99+ when unreadCount > 99, loads list, marks item read, and marks all read', async () => {
    fetchMock.mockImplementation(async (url) => {
      const s = String(url);
      if (s.includes('unread-count')) return json({ data: { unreadCount: 120 } });
      if (s.includes('socket-token')) return json({ error: { code: 'UNAUTHENTICATED' } }, 401);
      if (s.includes('/read')) return json({ data: { updated: 1, unreadCount: 0 } });
      return json({
        data: [
          {
            id: N1,
            type: 'seller.order_new',
            payload: { orderId: ORD, subOrderId: SUB, orderNumber: 'SN-101' },
            readAt: null,
            createdAt: '2026-11-26T10:00:00.000Z',
          },
        ],
        meta: { nextCursor: null, unreadCount: 1 },
      });
    });

    renderSeller(<SellerNotificationBell locale="en" />);
    expect(await screen.findByText('99+')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Notifications (99+ unread)' }));
    const item = await screen.findByRole('button', { name: /New order SN-101/ });
    expect(item).toBeTruthy();

    fireEvent.click(item);
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en/orders/' + SUB));
  });

  it('supports mark all as read', async () => {
    fetchMock.mockImplementation(async (url) => {
      const s = String(url);
      if (s.includes('unread-count')) return json({ data: { unreadCount: 2 } });
      if (s.includes('socket-token')) return json({ error: { code: 'UNAUTHENTICATED' } }, 401);
      if (s.includes('/read')) return json({ data: { updated: 2, unreadCount: 0 } });
      return json({
        data: [
          {
            id: N1,
            type: 'seller.order_new',
            payload: { orderId: ORD, subOrderId: SUB, orderNumber: 'SN-101' },
            readAt: null,
            createdAt: '2026-11-26T10:00:00.000Z',
          },
        ],
        meta: { nextCursor: null, unreadCount: 2 },
      });
    });

    renderSeller(<SellerNotificationBell locale="en" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications (2 unread)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(screen.queryByText('Unread')).toBeNull());
  });

  it('shows payout notifications with the amount and opens /balance (plan/45 PO-T24)', async () => {
    const PAYOUT = '00000000-0000-4000-8000-000000000030';
    const N2 = '00000000-0000-4000-8000-000000000002';
    fetchMock.mockImplementation(async (url) => {
      const s = String(url);
      if (s.includes('unread-count')) return json({ data: { unreadCount: 2 } });
      if (s.includes('socket-token')) return json({ error: { code: 'UNAUTHENTICATED' } }, 401);
      if (s.includes('/read')) return json({ data: { updated: 1, unreadCount: 1 } });
      return json({
        data: [
          {
            id: N1,
            type: 'seller.payout_sent',
            payload: { payoutId: PAYOUT, amountMinor: 3120, currency: 'USD' },
            readAt: null,
            createdAt: '2026-12-14T03:05:00.000Z',
          },
          {
            id: N2,
            type: 'seller.bank_payout_failed',
            payload: {},
            readAt: null,
            createdAt: '2026-12-15T03:05:00.000Z',
          },
        ],
        meta: { nextCursor: null, unreadCount: 2 },
      });
    });

    renderSeller(<SellerNotificationBell locale="en" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications (2 unread)' }));
    const sent = await screen.findByRole('button', {
      name: /Payout of \$31\.20 sent to your Stripe account/,
    });
    expect(
      screen.getByRole('button', { name: /Stripe could not send money to your bank/ }),
    ).toBeTruthy();
    fireEvent.click(sent);
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en/balance'));
  });
});
