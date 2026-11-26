import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderSeller } from '@/test/render';
import { BalanceView } from './balance-view';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BalanceView', () => {
  it('shows pending/available/total cards, entries with order link, and filters by bucket', async () => {
    fetchMock.mockImplementation(async (url) => {
      const s = String(url);
      if (s.endsWith('/api/seller/balance')) {
        return json({
          data: { currency: 'USD', pendingMinor: 1800, availableMinor: 900, totalMinor: 2700 },
        });
      }
      if (s.includes('bucket=available')) {
        return json({ data: [], meta: { nextCursor: null } });
      }
      return json({
        data: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            journalId: '00000000-0000-4000-8000-000000000002',
            journalType: 'sale',
            bucket: 'escrow',
            refType: 'sub_order',
            refId: '00000000-0000-4000-8000-000000000003',
            orderNumber: 'SN-101',
            debitMinor: 0,
            creditMinor: 1800,
            netMinor: 1800,
            currency: 'USD',
            description: null,
            createdAt: '2026-11-26T10:00:00.000Z',
          },
        ],
        meta: { nextCursor: null },
      });
    });

    renderSeller(<BalanceView locale="en" />);
    expect(await screen.findByText('$18.00')).toBeTruthy();
    expect(screen.getByText('$9.00')).toBeTruthy();
    expect(screen.getByText('$27.00')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Order SN-101' })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Available' }));
    await waitFor(() => expect(screen.getByText('No balance entries yet.')).toBeTruthy());
  });

  it('shows error state and retries', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ error: { code: 'INTERNAL' } }, 500))
      .mockResolvedValueOnce(json({ error: { code: 'INTERNAL' } }, 500))
      .mockResolvedValueOnce(
        json({ data: { currency: 'USD', pendingMinor: 0, availableMinor: 0, totalMinor: 0 } }),
      )
      .mockResolvedValueOnce(json({ data: [], meta: { nextCursor: null } }));

    renderSeller(<BalanceView locale="en" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No balance entries yet.')).toBeTruthy();
  });
});
