import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AdminOrderBox,
  AdminOrderDetail,
  AdminOrderParcel,
  AdminOrderSummary,
} from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { OrderDetailView } from './order-detail-view';
import { OrdersView } from './orders-view';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

function summary(n: number, o: Partial<AdminOrderSummary> = {}): AdminOrderSummary {
  return {
    id: id(n),
    isBeingChecked: false,
    orderNumber: `SN-261126-AAAA${n}`,
    status: 'placed',
    placedAt: '2026-11-26T08:00:00.000Z',
    buyerName: 'Jane Buyer',
    buyerEmail: 'jane@shopnetic.test',
    city: 'Austin',
    state: 'TX',
    paymentMethodType: 'card',
    grandTotalMinor: 2704,
    parcelCount: 1,
    late: false,
    ...o,
  };
}

function parcel(o: Partial<AdminOrderParcel> = {}): AdminOrderParcel {
  return {
    boxes: [],
    id: id(5),
    sellerName: 'Apex',
    status: 'packed',
    shipBy: '2026-11-28T08:00:00.000Z',
    late: false,
    itemsSubtotalMinor: 1999,
    platformDiscountMinor: 0,
    sellerDiscountMinor: 0,
    platformShippingDiscountMinor: 0,
    sellerShippingDiscountMinor: 0,
    shippingMinor: 499,
    taxMinor: 206,
    totalMinor: 2704,
    commissionMinor: 200,
    lines: [
      {
        id: id(6),
        title: 'Tee',
        qty: 2,
        unitPriceMinor: 999,
        lineTotalMinor: 1998,
        dealDiscountMinor: 0,
        volumeBps: 0,
        taxCode: null,
        taxMinor: 0,
        platformDiscountMinor: 0,
        sellerDiscountMinor: 0,
        campaignPlatformDiscountMinor: 0,
        campaignSellerDiscountMinor: 0,
      },
    ],
    tax: null,
    parcelCode: 'P-7F3K2',
    assignedTo: null,
    attempts: [],
    receivedBy: null,
    withoutCodeReason: null,
    flaggedAt: null,
    flagCheckedAt: null,
    payment: 'ok',
    refund: null,
    chargeback: null,
    cancelledBy: null,
    cancelReason: null,
    cancelNote: null,
    canCancel: true,
    canSendBack: false,
    documents: [],
    documentStatus: 'none',
    updatedAt: '2026-11-26T08:00:00.000Z',
    ...o,
  };
}

function detail(p: AdminOrderParcel = parcel()): AdminOrderDetail {
  return {
    id: id(1),
    isBeingChecked: false,
    orderNumber: 'SN-261126-AAAA1',
    status: 'placed',
    placedAt: '2026-11-26T08:00:00.000Z',
    paymentMethodType: 'card',
    itemsSubtotalMinor: 1999,
    shippingTotalMinor: 499,
    taxTotalMinor: 206,
    discountTotalMinor: 0,
    shippingDiscountTotalMinor: 0,
    grandTotalMinor: 2704,
    buyer: { accountId: id(2), email: 'jane@shopnetic.test' },
    spendTiers: [],
    deals: [],
    shippingAddress: {
      fullName: 'Jane Buyer',
      line1: '1 Congress Ave',
      line2: null,
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      phone: '+15125550100',
    },
    parcels: [p],
    events: [
      {
        id: id(7),
        subOrderId: null,
        type: 'placed',
        actorType: 'buyer',
        actorEmail: 'jane@shopnetic.test',
        payload: {},
        createdAt: '2026-11-26T08:00:00.000Z',
      },
    ],
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const page = (data: AdminOrderSummary[], nextCursor: string | null = null) =>
  json({ data, meta: { nextCursor } });
const fail = (code: string, status: number) => json({ error: { code, status } }, status);

const fetchMock = vi.fn<typeof fetch>();
const url = (n: number): string => String(fetchMock.mock.calls[n]?.[0]);
const lastBody = (): unknown => JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('OrdersView', () => {
  const show = (q = '', status: AdminOrderSummary['status'] | null = null) =>
    renderAdmin(
      <OrdersView locale="en" ordersPath="/en/x/orders" initialQ={q} initialStatus={status} />,
    );

  it('lists orders with buyer, place and a link; the filter from the address is sent', async () => {
    fetchMock.mockResolvedValueOnce(
      page([summary(1, { late: true, paymentMethodType: 'cod', buyerEmail: null })]),
    );
    show('jane', 'placed');
    const link = await screen.findByRole('link', { name: /SN-261126-AAAA1/ });
    expect(link.getAttribute('href')).toBe(`/en/x/orders/${id(1)}`);
    expect(within(link).getByText('Late')).toBeTruthy();
    expect(within(link).getByText('Cash on delivery')).toBeTruthy();
    expect(within(link).getByText(/Account deleted/)).toBeTruthy();
    expect(url(0)).toContain('q=jane');
    expect(url(0)).toContain('status=placed');
  });

  it('searches after typing stops, once', async () => {
    fetchMock.mockResolvedValue(page([summary(1)]));
    show();
    await screen.findByRole('link', { name: /AAAA1/ });
    const box = screen.getByRole('searchbox', { name: 'Search orders' });
    fireEvent.change(box, { target: { value: 'ja' } });
    fireEvent.change(box, { target: { value: 'jane@' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(url(1)).toContain('q=jane%40');
  });

  it('error with retry, empty search text, more pages without repeats', async () => {
    fetchMock.mockResolvedValueOnce(fail('INTERNAL', 500));
    show('nobody');
    expect(await screen.findByText('Something went wrong. Try again.')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(page([]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No order matches.')).toBeTruthy();
    cleanup();
    fetchMock.mockResolvedValueOnce(page([summary(1)], id(1)));
    show();
    const more = await screen.findByRole('button', { name: 'Show more' });
    fetchMock.mockResolvedValueOnce(page([summary(1), summary(2)]));
    fireEvent.click(more);
    expect(await screen.findByRole('link', { name: /AAAA2/ })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /AAAA1/ })).toHaveLength(1);
  });
});

describe('OrderDetailView', () => {
  const show = (first: Response) => {
    fetchMock.mockResolvedValueOnce(first);
    renderAdmin(<OrderDetailView locale="en" orderId={id(1)} ordersPath="/en/x/orders" />);
  };

  it('shows the buyer contact, the parcel and the history', async () => {
    show(json({ data: detail() }));
    expect(await screen.findByText('1 Congress Ave')).toBeTruthy();
    expect(screen.getByRole('link', { name: '+15125550100' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'jane@shopnetic.test' })).toBeTruthy();
    expect(screen.getByText('Parcel code P-7F3K2')).toBeTruthy();
    expect(screen.getByText('2 × Tee')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Stop the parcel/ })).toBeNull();
  });

  it('cancel needs a reason and a note, sends one request, shows the result', async () => {
    show(json({ data: detail() }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel the parcel from Apex' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel parcel' }));
    expect(dialog.getByText('Choose a reason.')).toBeTruthy();
    expect(dialog.getByText('Write at least 3 characters.')).toBeTruthy();
    fireEvent.click(dialog.getByRole('radio', { name: 'Buyer asked' }));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: '  Buyer called  ' } });
    fetchMock.mockResolvedValueOnce(
      json({
        data: detail(
          parcel({
            status: 'cancelled',
            cancelledBy: 'staff',
            cancelReason: 'buyer_request',
            canCancel: false,
          }),
        ),
      }),
    );
    const submit = dialog.getByRole('button', { name: 'Cancel parcel' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(await screen.findByText('Cancelled by staff: Buyer asked')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(url(1)).toContain(`/orders/parcels/${id(5)}/cancel`);
    expect(lastBody()).toEqual({
      expectedUpdatedAt: '2026-11-26T08:00:00.000Z',
      reason: 'buyer_request',
      note: 'Buyer called',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('changed meanwhile: the dialog closes and the newest state is shown', async () => {
    show(
      json({ data: detail(parcel({ status: 'picked_up', canCancel: false, canSendBack: true })) }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Stop the parcel from Apex and send it back' }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('radio', { name: 'Wrong item' }));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Wrong colour' } });
    fetchMock
      .mockResolvedValueOnce(fail('CONFLICT', 409))
      .mockResolvedValueOnce(
        json({ data: detail(parcel({ status: 'delivered', canCancel: false })) }),
      );
    fireEvent.click(dialog.getByRole('button', { name: 'Send back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Delivered')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /send it back/ })).toBeNull();
  });

  it('a failure that can be tried again stays in the dialog', async () => {
    show(json({ data: detail() }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel the parcel from Apex' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('radio', { name: 'Late' }));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Seller silent' } });
    fetchMock.mockResolvedValueOnce(fail('RATE_LIMITED', 429));
    await act(async () => {
      fireEvent.click(dialog.getByRole('button', { name: 'Cancel parcel' }));
    });
    expect(await dialog.findByText('Too many requests. Wait a moment and try again.')).toBeTruthy();
  });

  it('Esc closes the dialog and the focus goes back to the button', async () => {
    show(json({ data: detail() }));
    const button = await screen.findByRole('button', { name: 'Cancel the parcel from Apex' });
    button.focus();
    fireEvent.click(button);
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(button);
  });

  it('an unknown order says so without a retry', async () => {
    show(fail('ORDER_NOT_FOUND', 404));
    expect(await screen.findByText('This order does not exist.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('M2: shows spend tiers and code-only Discount so visible rows add up to total', async () => {
    const base = detail();
    show(
      json({
        data: {
          ...base,
          itemsSubtotalMinor: 13192,
          discountTotalMinor: 3039,
          shippingTotalMinor: 499,
          shippingDiscountTotalMinor: 499,
          taxTotalMinor: 837,
          grandTotalMinor: 10990,
          spendTiers: [
            {
              tierId: id(8),
              name: 'Apex bundle',
              ownerType: 'seller',
              sellerId: id(3),
              sellerName: 'Apex',
              discountMinor: 600,
            },
            {
              tierId: id(9),
              name: 'Spend more, save more',
              ownerType: 'platform',
              sellerId: null,
              sellerName: null,
              discountMinor: 1500,
            },
          ],
        },
      }),
    );

    expect(await screen.findByText('$131.92')).toBeTruthy();
    expect(screen.getByText('Apex bundle')).toBeTruthy();
    expect(screen.getByText('-$6.00')).toBeTruthy();
    expect(screen.getByText('Spend more, save more')).toBeTruthy();
    expect(screen.getByText('-$15.00')).toBeTruthy();
    expect(screen.getByText('-$9.39')).toBeTruthy();
    expect(screen.queryByText('-$30.39')).toBeNull();
    expect(screen.getByText('$109.90')).toBeTruthy();
  });

  it('shows open, won, and lost chargeback banners with translated reason labels and respond-by date', async () => {
    const openDetail = detail(
      parcel({
        chargeback: {
          id: id(7),
          disputeRef: 'dp_open_1',
          amountMinor: 2704,
          feeMinor: 1500,
          reason: 'fraudulent',
          status: 'needs_response',
          evidenceDueBy: '2026-12-20T00:00:00.000Z',
          openedAt: '2026-12-01T10:00:00.000Z',
          closedAt: null,
          outcome: null,
        },
      }),
    );
    show(json({ data: openDetail }));
    const openBanner = await screen.findByText(/Chargeback: Fraudulent, \$27\.04/);
    expect(openBanner.textContent).toContain('respond in Stripe by');

    cleanup();
    const wonDetail = detail(
      parcel({
        chargeback: {
          id: id(8),
          disputeRef: 'dp_won_1',
          amountMinor: 2704,
          feeMinor: 1500,
          reason: 'product_not_received',
          status: 'won',
          evidenceDueBy: null,
          openedAt: '2026-12-01T10:00:00.000Z',
          closedAt: '2026-12-10T10:00:00.000Z',
          outcome: 'won',
        },
      }),
    );
    show(json({ data: wonDetail }));
    expect(await screen.findByText('Chargeback (Product not received, $27.04): won')).toBeTruthy();

    cleanup();
    const lostDetail = detail(
      parcel({
        chargeback: {
          id: id(9),
          disputeRef: 'dp_lost_1',
          amountMinor: 2704,
          feeMinor: 1500,
          reason: 'some_unmapped_stripe_code',
          status: 'lost',
          evidenceDueBy: null,
          openedAt: '2026-12-01T10:00:00.000Z',
          closedAt: '2026-12-10T10:00:00.000Z',
          outcome: 'lost',
        },
      }),
    );
    show(json({ data: lostDetail }));
    expect(await screen.findByText('Chargeback (Other dispute, $27.04): lost')).toBeTruthy();
    expect(screen.queryByText(/some_unmapped_stripe_code/)).toBeNull();
  });

  it('shows parcel documents (even for anonymized buyer) and packing slip button on confirmed+ parcels', async () => {
    const docId = id(8);
    const orderDetail: AdminOrderDetail = {
      ...detail(
        parcel({
          status: 'confirmed',
          parcelCode: 'PK-99',
          documentStatus: 'issued',
          documents: [
            {
              id: docId,
              kind: 'invoice',
              number: 'INV-2026-000009',
              issuedAt: '2026-11-26T09:00:00.000Z',
              ready: true,
            },
          ],
        }),
      ),
      buyer: { accountId: id(9), email: null },
    };

    show(json({ data: orderDetail }));
    expect(await screen.findByText('Invoice INV-2026-000009')).toBeTruthy();

    let resolveSlip!: (res: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          resolveSlip = r;
        }),
    );
    const createUrlSpy = vi.fn(() => 'blob:admin-slip');
    const revokeSpy = vi.fn();
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrlSpy });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeSpy });

    const slipBtn = screen.getByRole('button', { name: 'Print packing slip' });
    fireEvent.click(slipBtn);
    expect(slipBtn).toBeDisabled();
    expect(screen.getByText('Preparing slip...')).toBeTruthy();

    resolveSlip(
      new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 200,
        headers: {
          'content-type': 'application/pdf',
          'content-disposition': 'attachment; filename="packing-slip-PK-99.pdf"',
        },
      }),
    );

    await waitFor(() => {
      expect(createUrlSpy).toHaveBeenCalledTimes(1);
    });
    expect(revokeSpy).not.toHaveBeenCalled();
    const revokeTimer = timeoutSpy.mock.calls.find(([, ms]) => ms === 30_000);
    expect(revokeTimer).toBeDefined();
    const revokeFn = revokeTimer?.[0];
    if (typeof revokeFn === 'function') revokeFn();
    expect(revokeSpy).toHaveBeenCalledWith('blob:admin-slip');
    timeoutSpy.mockRestore();

    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const clickedHrefs: string[] = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedHrefs.push(this.getAttribute('href') ?? '');
    });

    let resolveDoc!: (res: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          resolveDoc = r;
        }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(screen.getByText('Downloading...')).toBeTruthy();
    resolveDoc(
      new Response(JSON.stringify({ data: { url: 'https://cdn.test/admin-inv.pdf' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await waitFor(() => {
      expect(clickedHrefs).toContain('https://cdn.test/admin-inv.pdf');
    });
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
    clickSpy.mockRestore();

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'DOCUMENT_NOT_READY', status: 409 } }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(
      await screen.findByText('This document is still being prepared. Try again shortly.'),
    ).toBeTruthy();
  });

  it('shows campaign name and platform/seller split on admin order detail', async () => {
    const p = parcel();
    const withCampaign: AdminOrderDetail = detail({
      ...p,
      platformDiscountMinor: 150,
      sellerDiscountMinor: 350,
      lines: [
        {
          ...p.lines[0]!,
          unitPriceMinor: 2000,
          lineTotalMinor: 2000,
          platformDiscountMinor: 150,
          sellerDiscountMinor: 350,
          campaignEntryId: id(9),
          campaignName: '12.12 Sale',
          campaignPlatformDiscountMinor: 150,
          campaignSellerDiscountMinor: 350,
        },
      ],
    });
    show(json({ data: withCampaign }));
    expect(
      await screen.findByText('Campaign “12.12 Sale” (Shopnetic $1.50, seller $3.50)'),
    ).toBeTruthy();
  });

  const box = (n: number, o: Partial<AdminOrderBox>): AdminOrderBox => ({
    id: id(n),
    boxNo: n,
    status: 'waiting',
    items: [{ lineId: id(6), title: `Item ${n}`, qty: n }],
    packedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    packBy: null,
    late: false,
    cancelledBy: null,
    cancelReason: null,
    refund: null,
    canCancel: false,
    canSplit: false,
    canSendBack: false,
    refundFailed: false,
    warehouseName: `Store ${n}`,
    parcelCode: null,
    assignedTo: null,
    attempts: [],
    receivedBy: null,
    withoutCodeReason: null,
    flaggedAt: null,
    flagCheckedAt: null,
    label: null,
    way: 'own_staff',
    trackingNo: null,
    trackingUrl: null,
    trackingEvents: [],
    attentionReason: null,
    canMarkLost: false,
    labelSize: null,
    labelCharges: false,
    ...o,
  });

  it('lists two boxes with warehouse, code and staff, and prints a slip per box', async () => {
    const p = parcel({
      status: 'picked_up',
      boxes: [
        box(1, {
          status: 'picked_up',
          parcelCode: 'P-AAAAA',
          assignedTo: { id: id(5), email: 'anna@shopnetic.test' },
        }),
        box(2, {}),
      ],
    });
    const order = detail(p);
    const [placed] = order.events;
    if (!placed) throw new Error('no event');
    show(
      json({
        data: {
          ...order,
          events: [{ ...placed, subOrderId: p.id, type: 'packed', payload: { boxNo: 1 } }],
        },
      }),
    );
    const first = within(await screen.findByTestId('box-1'));
    expect(first.getByText('Warehouse: Store 1')).toBeTruthy();
    expect(first.getByText('Parcel code P-AAAAA')).toBeTruthy();
    expect(first.getByText('With anna@shopnetic.test')).toBeTruthy();
    expect(within(screen.getByTestId('box-2')).getByText('Not packed yet')).toBeTruthy();
    // The top-level code is the first box only: not shown next to the list.
    expect(screen.queryByText('Parcel code P-7F3K2')).toBeNull();
    expect(screen.getByText(/· box 1/)).toBeTruthy();

    fetchMock.mockResolvedValueOnce(fail('PACKING_SLIP_NOT_AVAILABLE', 409));
    fireEvent.click(screen.getByRole('button', { name: 'Packing slip, box 2' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain(`/packing-slip?boxId=${id(2)}`);
  });

  describe('one of two boxes (plan/50 SH3)', () => {
    const left = (two: Partial<AdminOrderBox>, one: Partial<AdminOrderBox> = {}) =>
      detail(
        parcel({
          status: 'picked_up',
          canCancel: false,
          canSendBack: true,
          boxes: [box(1, { status: 'picked_up', canSendBack: true, ...one }), box(2, two)],
        }),
      );
    const bodyOf = (n: number): unknown => JSON.parse(String(fetchMock.mock.calls[n]?.[1]?.body));

    it('cancels the box that waits; the other one stays', async () => {
      show(json({ data: left({ canCancel: true, late: true }) }));
      fireEvent.click(await screen.findByRole('button', { name: /^Cancel box 2 from/ }));
      const dialog = within(await screen.findByRole('dialog'));
      expect(dialog.getByText(/for the items in this box/)).toBeTruthy();
      fireEvent.click(dialog.getByRole('radio', { name: 'Late' }));
      fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Shop is closed' } });
      const after = left({
        status: 'cancelled',
        cancelledBy: 'staff',
        cancelReason: 'late',
        refund: { amountMinor: 2165, done: false, walletMinor: 0 },
      });
      fetchMock.mockResolvedValueOnce(json({ data: after }));
      fireEvent.click(dialog.getByRole('button', { name: 'Cancel box' }));
      const second = within(await screen.findByTestId('box-2'));
      expect(await second.findByText('Refund of $21.65 is running')).toBeTruthy();
      expect(second.getByText('Cancelled by staff: Late')).toBeTruthy();
      expect(second.queryByRole('button')).toBeNull();
      expect(bodyOf(1)).toMatchObject({ boxId: id(2), reason: 'late', note: 'Shop is closed' });
    });

    it('sends back only the box with delivery; there is no button for all', async () => {
      show(json({ data: left({}) }));
      const stop = await screen.findByRole('button', { name: /^Send box 1 from .* back$/ });
      expect(screen.queryByRole('button', { name: /^Stop the parcel/ })).toBeNull();
      fireEvent.click(stop);
      const dialog = within(await screen.findByRole('dialog'));
      fireEvent.click(dialog.getByRole('radio', { name: 'Buyer asked' }));
      fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Buyer called' } });
      fetchMock.mockResolvedValueOnce(
        json({ data: left({}, { status: 'returning', canSendBack: false }) }),
      );
      fireEvent.click(dialog.getByRole('button', { name: 'Send box back' }));
      expect(await within(screen.getByTestId('box-1')).findByText('Going back')).toBeTruthy();
      expect(bodyOf(1)).toMatchObject({ boxId: id(1), reason: 'buyer_request' });
    });

    it('a declined refund of a box can be asked for again, once per click', async () => {
      const refund = { amountMinor: 2165, done: false, walletMinor: 0 };
      show(json({ data: left({ status: 'cancelled', refund, refundFailed: true }) }));
      const again = await screen.findByRole('button', { name: /^Try the refund of box 2/ });
      expect(screen.getByText('Refund of $21.65 was declined')).toBeTruthy();
      fetchMock.mockResolvedValueOnce(fail('INTERNAL', 500));
      fireEvent.click(again);
      fireEvent.click(again);
      await waitFor(() => expect(again.hasAttribute('disabled')).toBe(false));
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[1]?.[0])).toContain(`/deliveries/${id(2)}/refund`);
      expect(screen.getByText('Refund of $21.65 was declined')).toBeTruthy();
    });
  });
});
