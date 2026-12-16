import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationItemSchema } from '@shopnetic/contracts';
import common from '../../../../messages/en/common.json';
import { BuyerNotificationBell } from './buyer-notification-bell';

const pushMock = vi.fn();
const sessionMock = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: pushMock }) }));
vi.mock('socket.io-client', () => ({
  io: () => ({ on: vi.fn(), disconnect: vi.fn() }),
}));
vi.mock('@/features/auth/session-store', () => ({
  useSession: () => sessionMock(),
}));

const N1 = '00000000-0000-4000-8000-000000000001';
const ORD = '00000000-0000-4000-8000-000000000010';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  pushMock.mockReset();
  sessionMock.mockReturnValue({
    status: 'user',
    user: { id: 'u1', email: 'buyer@x.test', emailVerified: true },
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderBell() {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={common}>
      <BuyerNotificationBell locale="en" />
    </NextIntlClientProvider>,
  );
}

describe('BuyerNotificationBell', () => {
  it('renders nothing when signed out', () => {
    sessionMock.mockReturnValue({ status: 'guest' });
    renderBell();
    expect(screen.queryByRole('button', { name: /Notifications/ })).toBeNull();
  });

  it('shows 99+ cap, loads list, and navigates on click', async () => {
    fetchMock.mockImplementation(async (url) => {
      const s = String(url);
      if (s.includes('unread-count')) return json({ data: { unreadCount: 105 } });
      if (s.includes('socket-token')) return json({ error: { code: 'UNAUTHORIZED' } }, 401);
      if (s.includes('/read')) return json({ data: { updated: 1, unreadCount: 0 } });
      return json({
        data: [
          {
            id: N1,
            type: 'buyer.parcel_delivered',
            payload: { orderId: ORD, orderNumber: 'SN-555' },
            readAt: null,
            createdAt: '2026-11-26T10:00:00.000Z',
          },
        ],
        meta: { nextCursor: null, unreadCount: 1 },
      });
    });

    renderBell();
    expect(await screen.findByText('99+')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Notifications (99+ unread)' }));
    const item = await screen.findByRole('button', { name: /Order SN-555 was delivered/ });
    fireEvent.click(item);
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en/account/orders/SN-555'));
  });

  it('opens the campaign from a "sale has started" notice (plan/49 CM-T38)', async () => {
    // Through the API's own schema: a field it does not know never reaches the bell.
    const item = notificationItemSchema.parse({
      id: N1,
      type: 'buyer.campaign_started',
      payload: { campaignId: ORD, campaignSlug: '12-12-sale', campaignName: '12.12 Sale' },
      readAt: null,
      createdAt: '2026-12-16T10:00:00.000Z',
    });
    fetchMock.mockImplementation(async (url) => {
      const s = String(url);
      if (s.includes('unread-count')) return json({ data: { unreadCount: 1 } });
      if (s.includes('socket-token')) return json({ error: { code: 'UNAUTHORIZED' } }, 401);
      if (s.includes('/read')) return json({ data: { updated: 1, unreadCount: 0 } });
      return json({ data: [item], meta: { nextCursor: null, unreadCount: 1 } });
    });
    renderBell();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications (1 unread)' }));
    fireEvent.click(await screen.findByRole('button', { name: /12\.12 Sale has started/ }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en/campaigns/12-12-sale'));
  });
});
