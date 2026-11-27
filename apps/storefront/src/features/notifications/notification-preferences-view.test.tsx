// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import commonMessages from '../../../messages/en/common.json';

const routerMock = { replace: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerMock,
}));

vi.mock('@/features/auth/session-store', () => ({
  useSession: () => ({
    status: 'user',
    user: { id: 'user-1', email: 'buyer@shopnetic.test', emailVerified: true },
  }),
}));

import { NotificationPreferencesView } from './notification-preferences-view';

describe('NotificationPreferencesView', () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders catalog event rows and quiet hours controls', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            catalog: [
              {
                eventKey: 'buyer.order_confirmed',
                audience: 'buyer',
                labelKey: 'events.buyerOrderConfirmed',
                category: 'transactional',
                digestEligible: false,
                channels: [
                  { channel: 'in_app', enabled: true, locked: false },
                  { channel: 'email', enabled: true, locked: true },
                ],
              },
            ],
            quietHoursStart: '22:00',
            quietHoursEnd: '07:00',
            timezone: 'UTC',
            marketingOptOut: false,
            pushSubscriptions: [],
          },
        }),
        { status: 200 },
      ),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
        <NotificationPreferencesView />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Order confirmed by seller')).toBeTruthy();
      expect(screen.getByText('Always on')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Save preferences' })).toBeTruthy();
    });
    const emailSwitch = screen.getByRole('switch', { name: 'Order confirmed by seller email' });
    expect((emailSwitch as HTMLButtonElement).disabled).toBe(true);
    expect(emailSwitch.className).toContain('min-h-11');
    expect(emailSwitch.className).toContain('min-w-11');
  });

  it('renders retry error state on 500', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 500 }));

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
        <NotificationPreferencesView />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Could not load notification preferences.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    });
  });
});
