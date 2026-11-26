// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import reviewsMessages from '../../../messages/en/reviews.json';
import { __setSessionForTests } from '../auth/session-store';
import { PdpReviewsSection } from './pdp-reviews-section';

const PROD_ID = '01936a1e-7c00-7000-8000-000000000001';

describe('PdpReviewsSection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    __setSessionForTests({ status: 'anon' });
  });

  it('renders empty state when product has no reviews', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            summary: {
              ratingAvg: 0,
              ratingCount: 0,
              distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
            },
            items: [],
            nextCursor: null,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <PdpReviewsSection productId={PROD_ID} locale="en" />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(
        screen.getByText('Be the first verified buyer to share feedback on this product.'),
      ).toBeTruthy();
    });
  });

  it('renders error state with retry button when API returns 500', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 500 }));

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <PdpReviewsSection productId={PROD_ID} locale="en" />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Could not load customer reviews.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    });
  });
});
