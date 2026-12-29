import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
        <DisputesAdminView locale="en" root="/en/base" />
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
        <DisputesAdminView locale="en" root="/en/base" />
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

describe('DisputesAdminView message reports (plan/48 MS-T10)', () => {
  const base = {
    targetType: 'message',
    reasonCategory: 'offensive',
    evidenceText: 'rude',
    status: 'pending',
    actionTaken: null,
    resolutionNote: null,
    createdAt: '2026-12-15T09:00:00.000Z',
  };
  const id = (n: number) => `01950000-0000-7000-8000-00000000040${n}`;
  const list = {
    data: [
      { ...base, id: id(1), targetId: id(2), targetLabel: 'Message', threadId: id(3) },
      {
        ...base,
        id: id(4),
        targetId: id(5),
        targetLabel: 'Message',
        threadId: null,
        contactAttempts: true,
        evidenceText: 'message_attempts',
      },
    ],
    meta: { nextCursor: null },
  };

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    mockSearchParams = new URLSearchParams();
  });

  it('offers open, warn, lock and restrict, and only dismiss when the thread is gone', async () => {
    mockSearchParams = new URLSearchParams('tab=reports');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async (_url, init) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({ data: {} }), { status: 201 })
        : new Response(JSON.stringify(list), { status: 200 }),
    );
    render(
      <NextIntlClientProvider locale="en" messages={reviewsMessages}>
        <DisputesAdminView locale="en" root="/en/base" />
      </NextIntlClientProvider>,
    );
    const link = await screen.findByRole('link', { name: 'Open conversation' });
    expect(link.getAttribute('href')).toBe(`/en/base/messaging?threadId=${id(3)}`);
    expect(screen.getAllByRole('button', { name: 'Dismiss' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Restrict sender' })).toHaveLength(1);
    expect(screen.queryByText('message_attempts')).toBeNull();
    expect(screen.getByText(/Tried 3 times in a day/)).toBeTruthy();

    const note = screen.getAllByPlaceholderText(/Note about your decision/)[0]!;
    fireEvent.change(note, { target: { value: 'Insults' } });
    fireEvent.click(screen.getByRole('button', { name: 'Restrict sender' }));
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: 'Open conversation' })).toBeNull(),
    );
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      status: 'actioned',
      actionTaken: 'sender_restricted',
      resolutionNote: 'Insults',
      restrictionDuration: '7d',
    });
  });

  it('loads the next page of reports behind the first (RV-24)', async () => {
    mockSearchParams = new URLSearchParams('tab=reports');
    vi.stubGlobal('fetch', fetchMock);
    const [first, second] = list.data;
    fetchMock.mockImplementation(
      async (url) =>
        new Response(
          JSON.stringify(
            String(url).includes('cursor=')
              ? { data: [second], meta: { nextCursor: null } }
              : { data: [first], meta: { nextCursor: id(1) } },
          ),
          { status: 200 },
        ),
    );
    render(
      <NextIntlClientProvider locale="en" messages={reviewsMessages}>
        <DisputesAdminView locale="en" root="/en/base" />
      </NextIntlClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Dismiss' })).toHaveLength(2));
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`/api/admin/reports?cursor=${id(1)}`);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('translates dispute message sender roles instead of showing raw enum values (RV-96)', async () => {
    mockSearchParams = new URLSearchParams('tab=disputes');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            {
              id: id(10),
              caseNumber: 'DSP-9001',
              subOrderId: id(11),
              buyerAccountId: id(12),
              sellerId: id(13),
              claimReason: 'not_received',
              disputedAmountMinor: 2500,
              status: 'under_review',
              sellerDeadlineAt: '2026-12-30T10:00:00.000Z',
              resolutionSummary: null,
              createdAt: '2026-12-20T10:00:00.000Z',
              messages: [
                {
                  id: id(14),
                  senderRole: 'buyer',
                  body: 'Still waiting.',
                  createdAt: '2026-12-20T10:05:00.000Z',
                },
              ],
            },
          ],
          meta: { nextCursor: null },
        }),
        { status: 200 },
      ),
    );
    render(
      <NextIntlClientProvider locale="en" messages={reviewsMessages}>
        <DisputesAdminView locale="en" root="/en/base" />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('DSP-9001')).toBeTruthy();
    expect(screen.getByText('Buyer:')).toBeTruthy();
    expect(screen.queryByText('buyer:')).toBeNull();
  });
});
