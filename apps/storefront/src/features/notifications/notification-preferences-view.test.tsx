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
                eventKey: 'order.placed',
                label: 'Order placed',
                category: 'transactional',
                digestEligible: false,
                channels: [
                  { channel: 'in_app', enabled: true },
                  { channel: 'email', enabled: true },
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
      expect(screen.getByText('Order placed')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Save preferences' })).toBeTruthy();
    });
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
