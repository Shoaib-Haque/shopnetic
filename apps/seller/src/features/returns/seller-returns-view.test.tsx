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

  it('a return number from the URL opens that return once', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('?tab=')
        ? new Response(JSON.stringify({ data: [], meta: { nextCursor: null } }), { status: 200 })
        : new Response('{}', { status: 404 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const view = (
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
        <SellerReturnsView locale="en" openReturn="RT-1" />
      </NextIntlClientProvider>
    );
    const { rerender } = render(view);
    rerender(view);
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/returns/RT-1')),
      ).toHaveLength(1),
    );
  });

  it('loads Coming tab and opens read-only detail', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/seller/returns?tab=coming')) {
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
      if (url.includes('/api/seller/returns/RT-261211-AAAAAA')) {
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

  it('validates inspection form (one message per failure) and prevents double submit', async () => {
    let inspectCalls = 0;
    const receivedDetail = {
      id: '01950000-0000-7000-8000-000000000010',
      returnNumber: 'RT-261212-CCCCCC',
      orderId: '01950000-0000-7000-8000-000000000011',
      subOrderId: '01950000-0000-7000-8000-000000000012',
      status: 'received',
      resolution: 'refund',
      reasonKind: 'changed_mind',
      pickupFeeMinor: 499,
      pickupFeePayer: 'buyer',
      sellerDeadlineAt: '2026-12-14T10:00:00.000Z',
      escalationDeadlineAt: null,
      approvedAt: '2026-12-11T10:00:00.000Z',
      pickedUpAt: '2026-12-11T12:00:00.000Z',
      receivedAt: '2026-12-12T10:00:00.000Z',
      decidedAt: null,
      closedAt: null,
      cancelledAt: null,
      createdAt: '2026-12-11T10:00:00.000Z',
      updatedAt: '2026-12-12T10:00:00.000Z',
      lines: [
        {
          id: '01950000-0000-7000-8000-000000000014',
          orderLineId: '01950000-0000-7000-8000-000000000015',
          title: 'Wool Scarf',
          qty: 1,
          reason: 'no_longer_needed',
          note: null,
          photos: [],
          inspection: null,
          inspectionNote: null,
          inspectionPhotos: [],
        },
      ],
      events: [],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/seller/returns/upload-url')) {
        return new Response(
          JSON.stringify({
            data: {
              uploadUrl: 'http://storage.test/put',
              fileKey: 'returns/seller-1/1797239486459-d1c0ac92-scuff.jpg',
              publicUrl: 'http://storage.test/scuff.jpg',
            },
          }),
          { status: 200 },
        );
      }
      if (url === 'http://storage.test/put') return new Response(null, { status: 200 });
      if (url.includes('/api/seller/returns?tab=to_inspect')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: receivedDetail.id,
                returnNumber: receivedDetail.returnNumber,
                orderNumber: 'SN-261212-DDDDDD',
                subOrderId: receivedDetail.subOrderId,
                status: 'received',
                resolution: 'refund',
                reasonKind: 'changed_mind',
                itemCount: 1,
                sellerDeadlineAt: receivedDetail.sellerDeadlineAt,
                firstItemTitle: 'Wool Scarf',
                firstReason: 'no_longer_needed',
                createdAt: receivedDetail.createdAt,
                updatedAt: receivedDetail.updatedAt,
              },
            ],
            meta: { nextCursor: null },
          }),
          { status: 200 },
        );
      }
      if (url.includes(`/api/seller/returns/${receivedDetail.returnNumber}/inspect`)) {
        inspectCalls += 1;
        await new Promise((r) => setTimeout(r, 40));
        return new Response(
          JSON.stringify({
            data: {
              ...receivedDetail,
              status: 'accepted',
              decidedAt: '2026-12-12T11:00:00.000Z',
              lines: [{ ...receivedDetail.lines[0]!, inspection: 'resellable' }],
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes(`/api/seller/returns/${receivedDetail.returnNumber}`)) {
        return new Response(JSON.stringify({ data: receivedDetail }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: [], meta: { nextCursor: null } }), {
        status: 200,
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'To inspect' }));
    await waitFor(() => expect(screen.getByText('RT-261212-CCCCCC')).toBeInTheDocument());
    fireEvent.click(screen.getByText('RT-261212-CCCCCC'));

    await waitFor(() => expect(screen.getByText('Inspect items')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Save inspection' }));
    expect(screen.getByText('Choose an inspection result for each item.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Reject' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save inspection' }));
    expect(screen.getByText('Enter a rejection reason.')).toBeInTheDocument();
    expect(screen.getByText('Upload at least 1 photo when rejecting an item.')).toBeInTheDocument();

    // RT5 review fix: the upload answer's fileKey is used, and the chip shows the seller's file name.
    const fileInput = document.querySelector('input[type="file"]');
    if (!(fileInput instanceof HTMLInputElement)) throw new Error('no file input');
    fireEvent.change(fileInput, {
      target: { files: [new File(['x'], 'scuff.jpg', { type: 'image/jpeg' })] },
    });
    expect(await screen.findByText('scuff.jpg')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Resellable (return to stock)' }));
    const saveBtn = screen.getByRole('button', { name: 'Save inspection' });
    fireEvent.click(saveBtn);
    fireEvent.click(saveBtn);

    await waitFor(() => expect(inspectCalls).toBe(1));
  });

  it('loads the next page of the open tab behind the first (RV-24)', async () => {
    const page = (n: number, nextCursor: string | null) =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: `01950000-0000-7000-8000-00000000010${n}`,
              returnNumber: `RT-261211-PAGE${n}`,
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
          meta: { nextCursor },
        }),
        { status: 200 },
      );
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('cursor=') ? page(2, null) : page(1, 'next-1'),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderView();

    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('RT-261211-PAGE2')).toBeInTheDocument();
    expect(screen.getByText('RT-261211-PAGE1')).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      '/api/seller/returns?tab=coming&cursor=next-1',
    );
  });
});
