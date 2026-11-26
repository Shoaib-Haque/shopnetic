// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import reviewsMessages from '../../../messages/en/reviews.json';
import { __setSessionForTests } from '../auth/session-store';
import { PdpQaSection } from './pdp-qa-section';

const PROD_ID = '01936a1e-7c00-7000-8000-000000000001';

describe('PdpQaSection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    __setSessionForTests({ status: 'anon' });
  });

  it('renders empty state when there are no questions', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { items: [], nextCursor: null } }), { status: 200 }),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <PdpQaSection productId={PROD_ID} locale="en" />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('No questions yet')).toBeTruthy();
    });
  });

  it('renders error state with retry button on 500', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 500 }));

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <PdpQaSection productId={PROD_ID} locale="en" />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Could not load questions.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    });
  });
});
