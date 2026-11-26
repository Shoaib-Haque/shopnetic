// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import reviewsMessages from '../../../messages/en/reviews.json';
import { DisputesAdminView } from './disputes-admin-view';

describe('DisputesAdminView', () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders empty disputes state', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [] }), { status: 200 }),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <DisputesAdminView locale="en" />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('No open disputes')).toBeTruthy();
    });
  });

  it('renders error state with retry button on 500', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 500 }));

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <DisputesAdminView locale="en" />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Could not load cases.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    });
  });

  it('renders resolved targetLabel instead of raw targetId UUID in Fraud Reports tab', async () => {
    const rawUuid = '00000000-0000-4000-8000-000000000999';
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                id: 'rep-1',
                targetType: 'product',
                targetId: rawUuid,
                targetLabel: 'Reported Gadget',
                reasonCategory: 'counterfeit',
                evidenceText: 'Fake serial sticker.',
                status: 'pending',
                createdAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200 },
        ),
      );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <DisputesAdminView locale="en" />
      </NextIntlClientProvider>,
    );

    const reportsTab = await screen.findByRole('button', { name: 'Fraud Reports' });
    fireEvent.click(reportsTab);

    await waitFor(() => {
      expect(screen.getByText('Reported Gadget')).toBeTruthy();
    });
    expect(screen.queryByText(rawUuid)).toBeNull();
  });
});
