import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

import ordersMessages from '../../../messages/en/orders.json';
import { AdminReturnsView } from './admin-returns-view';

vi.mock('@/features/admin-api/client', async () => {
  const actual = await vi.importActual<typeof import('@/features/admin-api/client')>(
    '@/features/admin-api/client',
  );
  return {
    ...actual,
    adminApi: vi.fn(),
  };
});

vi.mock('@/features/sellers/api', () => ({
  listSellersPage: vi.fn(async () => ({
    sellers: [
      {
        id: '01950000-0000-7000-8000-000000000008',
        accountId: '01950000-0000-7000-8000-000000000010',
        legalName: 'Acme Goods LLC',
        status: 'approved',
        kycStatus: 'verified',
        shop: {
          id: '01950000-0000-7000-8000-000000000011',
          slug: 'acme-goods',
          displayName: 'Acme Goods',
        },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    nextCursor: undefined,
  })),
}));

import { adminApi } from '@/features/admin-api/client';
const mockedAdminApi = vi.mocked(adminApi);

function renderView() {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={ordersMessages}>
      <AdminReturnsView locale="en" />
    </NextIntlClientProvider>,
  );
}

describe('AdminReturnsView (RT1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders filtered returns list and opens read-only detail', async () => {
    mockedAdminApi.mockImplementation(async (path: string) => {
      if (path.startsWith('/returns?')) {
        return {
          data: [
            {
              id: '01950000-0000-7000-8000-000000000001',
              returnNumber: 'RT-261211-CCCCCC',
              orderNumber: 'SN-261211-DDDDDD',
              subOrderId: '01950000-0000-7000-8000-000000000002',
              buyerAccountId: '01950000-0000-7000-8000-000000000009',
              sellerId: '01950000-0000-7000-8000-000000000008',
              sellerName: 'Acme Goods',
              status: 'approved',
              resolution: 'refund',
              reasonKind: 'changed_mind',
              itemCount: 1,
              firstItemTitle: 'Cotton Tee',
              firstReason: 'no_longer_needed',
              createdAt: '2026-12-11T10:00:00.000Z',
              updatedAt: '2026-12-11T10:00:00.000Z',
            },
          ],
          meta: { nextCursor: null },
        };
      }
      return {
        id: '01950000-0000-7000-8000-000000000001',
        returnNumber: 'RT-261211-CCCCCC',
        orderId: '01950000-0000-7000-8000-000000000003',
        subOrderId: '01950000-0000-7000-8000-000000000002',
        buyerAccountId: '01950000-0000-7000-8000-000000000009',
        sellerId: '01950000-0000-7000-8000-000000000008',
        status: 'approved',
        resolution: 'refund',
        reasonKind: 'changed_mind',
        pickupFeeMinor: 499,
        pickupFeePayer: 'buyer',
        sellerDeadlineAt: null,
        escalationDeadlineAt: null,
        disputeId: null,
        refundId: null,
        walletEntryId: null,
        replacementSubOrderId: null,
        approvedAt: '2026-12-11T10:00:00.000Z',
        pickedUpAt: null,
        receivedAt: null,
        decidedAt: null,
        closedAt: null,
        cancelledAt: null,
        createdAt: '2026-12-11T10:00:00.000Z',
        updatedAt: '2026-12-11T10:00:00.000Z',
        lines: [
          {
            id: '01950000-0000-7000-8000-000000000004',
            orderLineId: '01950000-0000-7000-8000-000000000005',
            title: 'Cotton Tee',
            qty: 1,
            reason: 'no_longer_needed',
            note: 'Changed size preference',
            photos: [],
            inspection: null,
            inspectionNote: null,
            inspectionPhotos: [],
          },
        ],
        events: [],
      };
    });

    renderView();
    expect(await screen.findByText('RT-261211-CCCCCC')).toBeInTheDocument();
    fireEvent.click(screen.getByText('RT-261211-CCCCCC'));
    expect(await screen.findByText('Changed size preference')).toBeInTheDocument();
    await waitFor(() => expect(mockedAdminApi).toHaveBeenCalledTimes(2));
  });

  it('RT3: shows a refused card refund and retries it once (button disabled while it runs)', async () => {
    const listRow = {
      id: '01950000-0000-7000-8000-000000000101',
      returnNumber: 'RT-261212-FFFFFF',
      orderNumber: 'SN-261212-GGGGGG',
      subOrderId: '01950000-0000-7000-8000-000000000102',
      buyerAccountId: '01950000-0000-7000-8000-000000000109',
      sellerId: '01950000-0000-7000-8000-000000000108',
      sellerName: 'Acme Goods',
      status: 'accepted',
      resolution: 'refund',
      reasonKind: 'changed_mind',
      itemCount: 1,
      firstItemTitle: 'Mug',
      firstReason: 'no_longer_needed',
      createdAt: '2026-12-12T10:00:00.000Z',
      updatedAt: '2026-12-12T10:00:00.000Z',
    };
    const detail = (status: 'failed' | 'succeeded') => ({
      id: listRow.id,
      returnNumber: listRow.returnNumber,
      orderId: '01950000-0000-7000-8000-000000000103',
      subOrderId: listRow.subOrderId,
      buyerAccountId: listRow.buyerAccountId,
      sellerId: listRow.sellerId,
      status: status === 'failed' ? 'accepted' : 'refunded',
      resolution: 'refund',
      reasonKind: 'changed_mind',
      pickupFeeMinor: 499,
      pickupFeePayer: 'buyer',
      sellerDeadlineAt: null,
      escalationDeadlineAt: null,
      disputeId: null,
      refundId: '01950000-0000-7000-8000-000000000110',
      walletEntryId: null,
      replacementSubOrderId: null,
      approvedAt: null,
      pickedUpAt: null,
      receivedAt: null,
      decidedAt: null,
      closedAt: null,
      cancelledAt: null,
      createdAt: '2026-12-12T10:00:00.000Z',
      updatedAt: '2026-12-12T10:00:00.000Z',
      lines: [],
      events: [],
      refund: {
        status,
        amountMinor: 581,
        failureCode: status === 'failed' ? 'card_declined' : null,
        succeededAt: status === 'failed' ? null : '2026-12-12T11:00:00.000Z',
      },
    });
    let release: () => void = () => {};
    mockedAdminApi.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path.startsWith('/returns?')) return { data: [listRow], meta: { nextCursor: null } };
      if (init?.method === 'POST') {
        await new Promise<void>((r) => {
          release = r;
        });
        return detail('succeeded');
      }
      return detail('failed');
    });

    renderView();
    fireEvent.click(await screen.findByText('RT-261212-FFFFFF'));
    expect(await screen.findByText('Card refund of $5.81 was refused')).toBeInTheDocument();
    expect(screen.getByText('Provider code: card_declined')).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Retry refund' });
    fireEvent.click(retry);
    const busy = await screen.findByRole('button', { name: 'Retrying…' });
    expect(busy).toBeDisabled();
    fireEvent.click(busy);
    release();
    expect(await screen.findByText('Refunded $5.81 to the card')).toBeInTheDocument();
    const posts = mockedAdminApi.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.[0]).toBe('/returns/RT-261212-FFFFFF/refund');
  });

  it('loads the next page behind the first, and an error keeps the rows shown (RV-24)', async () => {
    const row = (n: number) => ({
      id: `01950000-0000-7000-8000-00000000010${n}`,
      returnNumber: `RT-261211-PAGE${n}`,
      orderNumber: 'SN-261211-DDDDDD',
      subOrderId: '01950000-0000-7000-8000-000000000002',
      buyerAccountId: '01950000-0000-7000-8000-000000000009',
      sellerId: '01950000-0000-7000-8000-000000000008',
      sellerName: 'Acme Goods',
      status: 'approved',
      resolution: 'refund',
      reasonKind: 'changed_mind',
      itemCount: 1,
      firstItemTitle: 'Cotton Tee',
      firstReason: 'no_longer_needed',
      createdAt: '2026-12-11T10:00:00.000Z',
      updatedAt: '2026-12-11T10:00:00.000Z',
    });
    mockedAdminApi
      .mockReset()
      .mockResolvedValueOnce({ data: [row(1)], meta: { nextCursor: row(1).id } })
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ data: [row(2)], meta: { nextCursor: null } });
    renderView();

    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Show more' })).toBeEnabled());
    expect(screen.getByText('RT-261211-PAGE1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('RT-261211-PAGE2')).toBeInTheDocument();
    expect(screen.getByText('RT-261211-PAGE1')).toBeInTheDocument();
    expect(mockedAdminApi.mock.calls[2]?.[0]).toBe(`/returns?cursor=${row(1).id}`);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('uses a seller combobox instead of a raw UUID input (RV-76)', async () => {
    mockedAdminApi.mockResolvedValue({ data: [], meta: { nextCursor: null } });
    renderView();
    await waitFor(() => expect(mockedAdminApi).toHaveBeenCalledTimes(1));

    expect(screen.queryByPlaceholderText('Filter by seller UUID...')).toBeNull();
    fireEvent.click(screen.getByRole('combobox', { name: 'Seller' }));
    fireEvent.click(await screen.findByRole('option', { name: /Acme Goods/i }));
    await waitFor(() =>
      expect(mockedAdminApi).toHaveBeenLastCalledWith(
        '/returns?sellerId=01950000-0000-7000-8000-000000000008',
        { raw: true },
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear seller' }));
    await waitFor(() =>
      expect(mockedAdminApi).toHaveBeenLastCalledWith('/returns?', { raw: true }),
    );
  });
});
