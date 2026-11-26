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
});
