// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import reviewsMessages from '../../../messages/en/reviews.json';
import { ReviewsModerationView } from './reviews-moderation-view';

describe('ReviewsModerationView', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders empty queue state', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [], meta: { nextCursor: null } }), { status: 200 }),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <ReviewsModerationView locale="en" />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('No reviews in this queue')).toBeTruthy();
    });
  });

  it('renders error state with retry button on 500', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 500 }));

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <ReviewsModerationView locale="en" />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Could not load reviews.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    });
  });

  it('replaces raw UUID fallbacks for productTitle and authorLabel (RV-86)', async () => {
    const productUuid = '11111111-2222-3333-4444-555555555555';
    const accountUuid = '66666666-7777-8888-9999-000000000000';
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'r1',
              productId: productUuid,
              productTitle: productUuid,
              accountId: accountUuid,
              authorLabel: accountUuid,
              rating: 2,
              title: 'Defective',
              body: 'Stopped working.',
              status: 'under_review',
              flagReason: null,
              moderationNote: null,
              createdAt: '2026-12-20T10:00:00.000Z',
              media: [],
            },
          ],
          meta: { nextCursor: null },
        }),
        { status: 200 },
      ),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <ReviewsModerationView locale="en" />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText('Defective')).toBeTruthy();
    expect(screen.queryByText(new RegExp(productUuid))).toBeNull();
    expect(screen.queryByText(new RegExp(accountUuid))).toBeNull();
    expect(screen.getByText(/Unknown product/)).toBeTruthy();
    expect(screen.getByText(/Unknown buyer/)).toBeTruthy();
  });

  it('shows deleted suffix from API productDeleted and authorDeleted flags (RV-86)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'r2',
              productId: 'p2',
              productTitle: 'Old Boots',
              productDeleted: true,
              accountId: 'a2',
              authorLabel: 'ana@example.test',
              authorDeleted: true,
              rating: 4,
              title: 'Worn well',
              body: 'Held up for a year.',
              status: 'under_review',
              flagReason: null,
              moderationNote: null,
              createdAt: '2026-12-20T10:00:00.000Z',
              media: [],
            },
          ],
          meta: { nextCursor: null },
        }),
        { status: 200 },
      ),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <ReviewsModerationView locale="en" />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText('Worn well')).toBeTruthy();
    expect(screen.getByText(/Old Boots \(deleted\)/)).toBeTruthy();
    expect(screen.getByText(/ana@example\.test \(deleted\)/)).toBeTruthy();
  });
});
