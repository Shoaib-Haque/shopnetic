import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import reviewsMessages from '../../../messages/en/reviews.json';
import { DisputesAdminView } from './disputes-admin-view';

let mockSearchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
}));

const fetchMock = vi.fn<typeof fetch>();

describe('DisputesAdminView URL tab param (plan/30 RP3-fix)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: { items: [], nextCursor: null } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    mockSearchParams = new URLSearchParams();
  });

  it('opens the Fraud Reports tab when ?tab=reports is in the URL', async () => {
    mockSearchParams = new URLSearchParams('tab=reports');
    render(
      <NextIntlClientProvider locale="en" messages={reviewsMessages}>
        <DisputesAdminView locale="en" />
      </NextIntlClientProvider>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const reportsTabBtn = screen.getByRole('button', { name: /Fraud reports/i });
    expect(reportsTabBtn.className).toContain('bg-primary');
  });
});
