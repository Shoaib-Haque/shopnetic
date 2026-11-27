// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import adminMessages from '../../../messages/en/admin.json';
import { NotificationTemplatesView } from './notification-templates-view';

describe('NotificationTemplatesView', () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders empty state when no templates exist', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [] }), { status: 200 }),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={adminMessages}>
        <NotificationTemplatesView />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('No active templates found.')).toBeTruthy();
    });
  });

  it('renders error state with retry button on 500', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 500 }));

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={adminMessages}>
        <NotificationTemplatesView />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Could not load notification templates.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    });
  });

  it('filters out orphan parent-key templates and selects the first valid case key', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'tpl-orphan',
              eventKey: 'buyer.order_cancelled',
              channel: 'email',
              locale: 'en',
              version: 1,
              subject: 'Old parent subject',
              bodyTemplate: '{{cancelIntro}}',
              isActive: true,
              updatedAt: '2026-11-27T00:00:00.000Z',
            },
            {
              id: 'tpl-case',
              eventKey: 'buyer.order_cancelled.by_buyer_card',
              channel: 'email',
              locale: 'en',
              version: 1,
              subject: 'Order {{orderNumber}}: parcel from {{sellerName}} cancelled',
              bodyTemplate: 'You cancelled your parcel from {{sellerName}}.',
              isActive: true,
              updatedAt: '2026-11-27T00:00:00.000Z',
            },
          ],
        }),
        { status: 200 },
      ),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={adminMessages}>
        <NotificationTemplatesView />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('By buyer (card)')).toBeTruthy();
    });
    expect(screen.queryByDisplayValue('Old parent subject')).toBeNull();
    const select = screen.getByLabelText('Event key') as HTMLSelectElement;
    expect(select.value).toBe('buyer.order_cancelled.by_buyer_card');
  });
});
