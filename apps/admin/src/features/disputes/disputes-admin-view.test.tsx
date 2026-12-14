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

describe('DisputesAdminView return cases (plan/47 RT5, RT-T17)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('shows the lines with both sides, notes and photo links through the proxy', async () => {
    const line = {
      id: '01950000-0000-7000-8000-000000000301',
      title: 'Jacket',
      qty: 1,
      reason: 'no_longer_needed',
      note: 'Never worn',
      photos: ['returns/b/1.jpg'],
      inspection: 'rejected',
      inspectionNote: 'Tags removed',
      inspectionPhotos: ['returns/s/1.jpg'],
      photoUrls: [
        'http://localhost:4000/admin/v1/storage/view?key=returns%2Fb%2F1.jpg&token=t&expires=1',
      ],
      inspectionPhotoUrls: ['https://bucket.s3.example/returns/s/1.jpg?sig=x'],
    };
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'd1',
              caseNumber: 'DISP-2026-ABCDEF',
              claimReason: 'return_rejected',
              disputedAmountMinor: 4900,
              status: 'under_review',
              sellerDeadlineAt: '2026-12-14T10:00:00.000Z',
              createdAt: '2026-12-14T10:00:00.000Z',
              messages: [],
              returnCase: {
                id: '01950000-0000-7000-8000-000000000300',
                returnNumber: 'RT-261214-XXXXXX',
                status: 'under_review',
                reasonKind: 'changed_mind',
                resolution: 'refund',
                lines: [line],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    render(
      <NextIntlClientProvider locale="en" messages={reviewsMessages}>
        <DisputesAdminView locale="en" />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('Return RT-261214-XXXXXX')).toBeInTheDocument();
    expect(screen.getByText('Return rejected')).toBeInTheDocument();
    expect(screen.getByText('Never worn')).toBeInTheDocument();
    expect(screen.getByText('Tags removed')).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: /Photo 1/ });
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/api/admin/storage/view?key=returns%2Fb%2F1.jpg&token=t&expires=1',
      'https://bucket.s3.example/returns/s/1.jpg?sig=x',
    ]);
  });
});
