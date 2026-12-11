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
});
