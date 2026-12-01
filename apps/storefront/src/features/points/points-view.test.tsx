import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import commonMessages from '../../../messages/en/common.json';
import { PointsView } from './points-view';

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const session = { status: 'user', user: { id: 'u1', email: 'b@x.test', role: 'buyer' } };
vi.mock('@/features/auth/session-store', () => ({ useSession: () => session }));

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;

const ENTRY = {
  id: '01a22c12-0000-7000-8000-0000000000e1',
  kind: 'earn',
  points: 45,
  orderId: '01a22c12-0000-7000-8000-0000000000e2',
  orderNumber: 'SN-1',
  reason: null,
  expiresAt: '2027-12-01T00:00:00.000Z',
  remaining: 45,
  createdAt: '2026-12-01T00:00:00.000Z',
};

function renderView() {
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <PointsView locale="en" />
    </NextIntlClientProvider>,
  );
}

describe('PointsView (plan/34 LP7)', () => {
  beforeEach(() => {
    global.fetch = vi.fn(async (url: RequestInfo | URL) =>
      String(url).startsWith('/api/points/entries')
        ? json({ data: [ENTRY], meta: { nextCursor: null } })
        : String(url) === '/api/points/check-in'
          ? json({ data: { points: 5, streakDay: 3, balance: 1550 } })
          : json({
              data: {
                balance: 1545,
                valueMinor: 1545,
                minBalance: 500,
                step: 100,
                checkin: {
                  checkedInToday: false,
                  streakDay: 2,
                  nextPoints: 5,
                  today: '2026-12-01',
                },
                expiring: { points: 45, expiresAt: '2026-12-20T00:00:00.000Z' },
              },
            }),
    ) as typeof fetch;
  });
  afterEach(() => cleanup());

  it('shows the balance, its value and the history with an order link', async () => {
    renderView();
    expect((await screen.findByTestId('points-balance')).textContent).toContain('1,545 points');
    expect(screen.getByText('Worth $15.45')).toBeTruthy();
    expect(screen.getByText('Earned')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Order SN-1' }).getAttribute('href')).toBe(
      '/en/account/orders/SN-1',
    );
    expect(screen.getByText('+45 pts')).toBeTruthy();
  });

  it('a server error shows retry, which loads again', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json({ error: { code: 'INTERNAL' } }, 500));
    global.fetch = fetchMock;
    renderView();
    expect(await screen.findByText("We couldn't load your points. Please try again.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
  });

  it('check-in: shows the streak, checks in once and reloads (CI1, EX2)', async () => {
    renderView();
    expect((await screen.findByTestId('points-expiring')).textContent).toContain(
      '45 points expire on Dec 20, 2026',
    );
    expect(screen.getByText('Check in today for 5 points.')).toBeTruthy();
    const fetchMock = vi.mocked(global.fetch);
    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u) === '/api/points/check-in')).toBe(true),
    );
    // Reload after the check-in: summary + entries again.
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([u]) => String(u) === '/api/points')).toHaveLength(2),
    );
  });
});
