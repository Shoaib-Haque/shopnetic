import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderAdmin } from '@/test/render';
import { LedgerView } from './ledger-view';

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

describe('LedgerView', () => {
  it('renders account balances and journals with debit/credit lines', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        data: {
          accounts: [
            {
              id: '00000000-0000-4000-8000-000000000001',
              code: 'commission_revenue',
              type: 'revenue',
              ownerType: 'platform',
              ownerId: null,
              debitMinor: 0,
              creditMinor: 200,
              balanceMinor: 200,
            },
          ],
          journals: [
            {
              id: '00000000-0000-4000-8000-000000000002',
              type: 'commission',
              refType: 'sub_order',
              refId: '00000000-0000-4000-8000-000000000003',
              currency: 'USD',
              description: null,
              createdAt: '2026-11-26T10:00:00.000Z',
              entries: [
                {
                  id: '00000000-0000-4000-8000-000000000004',
                  accountCode: 'escrow:s1',
                  accountType: 'liability',
                  debitMinor: 200,
                  creditMinor: 0,
                },
                {
                  id: '00000000-0000-4000-8000-000000000005',
                  accountCode: 'commission_revenue',
                  accountType: 'revenue',
                  debitMinor: 0,
                  creditMinor: 200,
                },
              ],
            },
          ],
        },
        meta: { nextCursor: null },
      }),
    );

    renderAdmin(<LedgerView locale="en" />);
    expect(await screen.findByText('escrow:s1')).toBeTruthy();
    expect(screen.getByText('+$2.00')).toBeTruthy();
    expect(screen.getByText('Debit $2.00')).toBeTruthy();
    expect(screen.getByText('Credit $2.00')).toBeTruthy();
  });

  it('shows error state and retries', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ error: { code: 'INTERNAL' } }, 500))
      .mockResolvedValueOnce(
        json({ data: { accounts: [], journals: [] }, meta: { nextCursor: null } }),
      );

    renderAdmin(<LedgerView locale="en" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No journals match the current filter.')).toBeTruthy();
  });
});
