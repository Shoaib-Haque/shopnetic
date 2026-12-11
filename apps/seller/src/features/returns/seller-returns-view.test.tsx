import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

import commonMessages from '../../../messages/en/common.json';
import { SellerReturnsView } from './seller-returns-view';

function renderView() {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
      <SellerReturnsView locale="en" />
    </NextIntlClientProvider>,
  );
}

describe('SellerReturnsView (RT1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('loads Coming tab and opens read-only detail', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/seller/v1/returns?tab=coming')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: '01950000-0000-7000-8000-000000000001',
                returnNumber: 'RT-261211-AAAAAA',
                orderNumber: 'SN-261211-BBBBBB',
                subOrderId: '01950000-0000-7000-8000-000000000002',
                status: 'approved',
                resolution: 'refund',
                reasonKind: 'seller_fault',
                itemCount: 1,
                firstItemTitle: 'Ceramic Mug',
                firstReason: 'damaged',
                createdAt: '2026-12-11T10:00:00.000Z',
                updatedAt: '2026-12-11T10:00:00.000Z',
              },
            ],
            meta: { nextCursor: null },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/seller/v1/returns/RT-261211-AAAAAA')) {
        return new Response(
          JSON.stringify({
            data: {
              id: '01950000-0000-7000-8000-000000000001',
              returnNumber: 'RT-261211-AAAAAA',
              orderId: '01950000-0000-7000-8000-000000000003',
              subOrderId: '01950000-0000-7000-8000-000000000002',
              status: 'approved',
              resolution: 'refund',
              reasonKind: 'seller_fault',
              pickupFeeMinor: 499,
              pickupFeePayer: 'seller',
              sellerDeadlineAt: null,
              escalationDeadlineAt: null,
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
                  title: 'Ceramic Mug',
                  qty: 1,
                  reason: 'damaged',
                  note: 'Cracked handle',
                  photos: ['returns/buyer/p1.jpg'],
                  inspection: null,
                  inspectionNote: null,
                  inspectionPhotos: [],
                },
              ],
              events: [],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ data: [], meta: { nextCursor: null } }), {
        status: 200,
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderView();
    expect(await screen.findByText('RT-261211-AAAAAA')).toBeInTheDocument();
    fireEvent.click(screen.getByText('RT-261211-AAAAAA'));
    expect(await screen.findByText('Cracked handle')).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});
