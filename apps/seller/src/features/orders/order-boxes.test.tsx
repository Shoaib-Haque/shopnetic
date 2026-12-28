import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { SellerOrderBox, SellerOrderDetail, SellerOrdersPage } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { boxesToPack, isToBePacked, justPacked, labelBoxes, tabOfOrder } from './boxes';
import { LabelLoader } from './label-view';
import { OrderDetailView } from './order-detail-view';
import { OrdersView } from './orders-view';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const fetchMock = vi.fn<typeof fetch>();
const AT = '2026-11-25T08:00:00.000Z';
const uuid = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;

function box(n: number, over: Partial<SellerOrderBox> = {}): SellerOrderBox {
  return {
    id: uuid(n),
    boxNo: n,
    status: 'waiting',
    items: [{ lineId: uuid(8), title: n === 1 ? 'Cotton Tee' : 'Phone Case', qty: n }],
    packedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    packBy: AT,
    late: false,
    cancelledBy: null,
    cancelReason: null,
    refund: null,
    canCancel: false,
    canSplit: false,
    warehouseName: n === 1 ? 'Austin' : 'Reno',
    parcelCode: null,
    way: 'own_staff',
    trackingNo: null,
    trackingUrl: null,
    trackingEvents: [],
    label: null,
    labelSize: null,
    labelCharges: false,
    ...over,
  };
}
const packedBox = (n: number, code: string): SellerOrderBox =>
  box(n, { status: 'packed', packedAt: AT, parcelCode: code });

function order(over: Partial<SellerOrderDetail> = {}): SellerOrderDetail {
  return {
    id: uuid(5),
    paymentCheck: false,
    orderNumber: 'SN-261125-AAAA01',
    status: 'confirmed',
    placedAt: AT,
    shipBy: AT,
    late: false,
    buyerName: 'Jane Buyer',
    buyerCity: 'Austin',
    itemCount: 3,
    firstItemTitle: 'Cotton Tee',
    lineCount: 2,
    itemsSubtotalMinor: 3998,
    platformDiscountMinor: 0,
    sellerDiscountMinor: 0,
    platformShippingDiscountMinor: 0,
    sellerShippingDiscountMinor: 0,
    commissionMinor: 400,
    parcelCode: null,
    boxes: [box(1), box(2)],
    paymentFailed: false,
    cancelReason: null,
    returnReason: null,
    updatedAt: AT,
    paymentMethodType: 'card',
    cancelledBy: null,
    cancelNote: null,
    lines: [],
    events: [],
    spendTiers: [],
    deals: [],
    documents: [],
    documentStatus: 'none',
    ...over,
  };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('rules for several boxes', () => {
  it('a box that waits keeps the order in "to pack" after another one has left', () => {
    const left = order({
      status: 'picked_up',
      boxes: [box(1, { status: 'picked_up', parcelCode: 'P-1' }), box(2)],
    });
    expect(tabOfOrder(left)).toBe('to_pack');
    expect(isToBePacked(left)).toBe(true);
    expect(boxesToPack(left).map((b) => b.boxNo)).toEqual([2]);
    const gone = { ...left, boxes: left.boxes.slice(0, 1) };
    expect(tabOfOrder(gone)).toBe('with_delivery');
    expect(isToBePacked(gone)).toBe(false);
  });

  it('nothing is packed before the order is confirmed', () => {
    expect(boxesToPack(order({ status: 'pending' }))).toEqual([]);
  });

  it('knows which boxes one click has packed', () => {
    const before = order({ boxes: [packedBox(1, 'P-1'), box(2)] });
    const after = order({ boxes: [packedBox(1, 'P-1'), packedBox(2, 'P-2')] });
    expect(justPacked(before, after).map((b) => b.parcelCode)).toEqual(['P-2']);
  });

  it('labels: one box, every packed box, or the order when it is one box', () => {
    const o = order({ boxes: [packedBox(1, 'P-1'), packedBox(2, 'P-2')], status: 'packed' });
    expect(labelBoxes(o).map((l) => l.parcelCode)).toEqual(['P-1', 'P-2']);
    expect(labelBoxes(o, uuid(2))).toEqual([
      { key: uuid(2), parcelCode: 'P-2', itemCount: 2, boxNo: 2 },
    ]);
    expect(labelBoxes(o, uuid(9))).toEqual([]);
    expect(
      labelBoxes(order({ boxes: [box(1)], status: 'packed', parcelCode: 'P-9' })).map(
        (l) => l.boxNo,
      ),
    ).toEqual([null]);
  });
});

describe('order page with two boxes', () => {
  it('lists both with warehouse and items, and packs only the one that was clicked', async () => {
    renderSeller(<OrderDetailView initialOrder={order()} locale="en" />);
    const second = screen.getByTestId('box-2');
    expect(within(second).getByText('Box 2 of 2')).toBeInTheDocument();
    expect(within(second).getByText('Warehouse: Reno')).toBeInTheDocument();
    expect(within(second).getByText('2 × Phone Case')).toBeInTheDocument();
    expect(within(second).queryByText(/Cotton Tee/)).toBeNull();
    expect(screen.getByText('2 boxes, 0 packed')).toBeInTheDocument();

    fetchMock.mockResolvedValueOnce(
      json({ data: order({ boxes: [box(1), packedBox(2, 'P-7F3K2')] }) }),
    );
    const button = within(second).getByRole('button', { name: 'Mark box 2 as packed' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByTestId('parcel-code')).toHaveTextContent('P-7F3K2');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(`/api/seller/orders/${uuid(5)}/pack`);
    expect(JSON.parse(String(init?.body))).toEqual({ expectedUpdatedAt: AT, boxId: uuid(2) });

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(within(second).getByText('P-7F3K2')).toBeInTheDocument();
    expect(
      within(second).getByRole('link', { name: 'Print label of box 2, order SN-261125-AAAA01' }),
    ).toHaveAttribute('href', `/en/orders/${uuid(5)}/label?box=${uuid(2)}`);
    expect(screen.getByRole('button', { name: 'Mark box 1 as packed' })).toBeInTheDocument();
  });

  it('packs all at once and shows every code', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        data: order({ status: 'packed', boxes: [packedBox(1, 'P-1'), packedBox(2, 'P-2')] }),
      }),
    );
    renderSeller(<OrderDetailView initialOrder={order()} locale="en" />);
    fireEvent.click(screen.getByRole('button', { name: 'Mark all boxes as packed' }));
    await waitFor(() => expect(screen.getAllByTestId('parcel-code')).toHaveLength(2));
    const [, init] = fetchMock.mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({ expectedUpdatedAt: AT });
  });

  it('a waiting box can be packed after the other one left, but the order not cancelled', () => {
    renderSeller(
      <OrderDetailView
        initialOrder={order({
          status: 'picked_up',
          boxes: [box(1, { status: 'picked_up', parcelCode: 'P-1' }), box(2)],
        })}
        locale="en"
      />,
    );
    expect(screen.getByRole('button', { name: 'Mark box 2 as packed' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cancel order/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to orders' })).toHaveAttribute(
      'href',
      '/en/orders?tab=to_pack',
    );
  });

  const sent = box(1, { status: 'picked_up', parcelCode: 'P-1' });
  const bodyOf = (n: number): unknown => JSON.parse(String(fetchMock.mock.calls[n]?.[1]?.body));

  it('sends some items later: not none, not all, not more than there are (plan/50 SH3)', async () => {
    const big = box(1, {
      canSplit: true,
      items: [
        { lineId: uuid(7), title: 'Cotton Tee', qty: 2 },
        { lineId: uuid(8), title: 'Phone Case', qty: 1 },
      ],
    });
    renderSeller(<OrderDetailView initialOrder={order({ boxes: [big] })} locale="en" />);
    fireEvent.click(screen.getByRole('button', { name: 'Send some items later' }));
    const save = screen.getByRole('button', { name: 'Send later' });
    const tee = screen.getByLabelText(/Cotton Tee/);
    const phone = screen.getByLabelText(/Phone Case/);
    fireEvent.click(save);
    expect(screen.getByRole('alert')).toHaveTextContent('Choose at least one item');
    fireEvent.change(tee, { target: { value: '3' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Enter whole numbers');
    fireEvent.change(tee, { target: { value: '2' } });
    fireEvent.change(phone, { target: { value: '1' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Leave at least one item');
    fireEvent.change(phone, { target: { value: '0' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(json({ data: order({ boxes: [box(1), box(2)] }) }));
    fireEvent.click(save);
    fireEvent.click(save);
    await screen.findByTestId('box-2');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/seller/orders/${uuid(5)}/split`);
    expect(bodyOf(0)).toEqual({
      expectedUpdatedAt: AT,
      boxId: uuid(1),
      items: [{ lineId: uuid(7), qty: 2 }],
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps what was typed when the save fails', async () => {
    renderSeller(
      <OrderDetailView
        initialOrder={order({ boxes: [box(1), box(2, { canSplit: true })] })}
        locale="en"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send some items of box 2 later' }));
    fireEvent.change(screen.getByLabelText(/Phone Case/), { target: { value: '1' } });
    fetchMock.mockResolvedValueOnce(json({ error: { code: 'INTERNAL' } }, 500));
    fireEvent.click(screen.getByRole('button', { name: 'Send later' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send later' })).toBeEnabled());
    expect(screen.getByLabelText(/Phone Case/)).toHaveValue(1);
  });

  it('cancels one box after another has left, and says the buyer is refunded', async () => {
    const before = order({
      status: 'picked_up',
      boxes: [sent, box(2, { canCancel: true, late: true })],
    });
    renderSeller(<OrderDetailView initialOrder={before} locale="en" />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel box 2' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Cancel box 2 of order SN-261125-AAAA01?');
    expect(dialog).toHaveTextContent('refund for the items in this box');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel box' }));
    expect(within(dialog).getByText('Please choose a reason.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep box' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a cancelled box says by whom and why, and that its items are refunded', () => {
    const cancelled = box(2, {
      status: 'cancelled',
      cancelledBy: 'system',
      cancelReason: 'late',
    });
    renderSeller(
      <OrderDetailView
        initialOrder={order({ status: 'picked_up', boxes: [sent, cancelled] })}
        locale="en"
      />,
    );
    const row = within(screen.getByTestId('box-2'));
    expect(row.getByText('Cancelled automatically: Too late')).toBeInTheDocument();
    expect(row.getByText(/The buyer gets a refund for these items/)).toBeInTheDocument();
    expect(row.queryByRole('button')).toBeNull();
    expect(screen.getByText(/Refunded boxes are not taken off here/)).toBeInTheDocument();
    expect(within(screen.getByTestId('box-1')).queryByText(/refund/)).toBeNull();
  });

  it('receives one box back although the other one arrived', async () => {
    const arrived = box(1, { status: 'delivered', parcelCode: 'P-1' });
    const before = order({
      status: 'delivered',
      boxes: [arrived, box(2, { status: 'returning', parcelCode: 'P-2' })],
    });
    expect(tabOfOrder(before)).toBe('with_delivery');
    renderSeller(<OrderDetailView initialOrder={before} locale="en" />);
    fireEvent.click(screen.getByRole('button', { name: 'Received box 2 back' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Box 2 of order SN-261125-AAAA01 is back?');
    fireEvent.click(within(dialog).getByRole('radio', { name: /Damaged/ }));
    fetchMock.mockResolvedValueOnce(
      json({
        data: order({ status: 'delivered', boxes: [arrived, box(2, { status: 'returned' })] }),
      }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Received back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(bodyOf(0)).toEqual({ expectedUpdatedAt: AT, condition: 'damaged', boxId: uuid(2) });
    expect(within(screen.getByTestId('box-2')).getByText('Returned')).toBeInTheDocument();
  });

  it('prints a slip per box', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: 'PACKING_SLIP_NOT_AVAILABLE' } }, 409));
    renderSeller(<OrderDetailView initialOrder={order()} locale="en" />);
    expect(screen.queryByRole('button', { name: 'Print packing slip' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Packing slip, box 2' }));
    await screen.findByRole('alert');
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/seller/orders/${uuid(5)}/packing-slip?boxId=${uuid(2)}`,
    );
  });

  it('one box looks as before', () => {
    renderSeller(<OrderDetailView initialOrder={order({ boxes: [box(1)] })} locale="en" />);
    expect(screen.queryByText('Boxes')).toBeNull();
    expect(screen.getByRole('button', { name: 'Mark as packed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print packing slip' })).toBeInTheDocument();
  });
});

it('the list keeps a half-packed order in "to pack" after the first box has left', async () => {
  const left = order({
    status: 'picked_up',
    boxes: [box(1, { status: 'picked_up', parcelCode: 'P-1' }), box(2)],
  });
  const page: SellerOrdersPage = {
    data: [left],
    nextCursor: null,
    counts: {
      to_confirm: 0,
      to_pack: 1,
      waiting_pickup: 0,
      with_delivery: 0,
      delivered: 0,
      cancelled: 0,
      returned: 0,
    },
  };
  renderSeller(
    <OrdersView
      locale="en"
      initialTab="to_pack"
      initialQuery=""
      initialPage={page}
      autoAcceptOrders={false}
    />,
  );
  expect(screen.getByText('2 boxes, 1 packed')).toBeInTheDocument();
  expect(screen.getByText(/Pack by/)).toBeInTheDocument();
  fetchMock.mockResolvedValueOnce(
    json({ data: { ...left, boxes: [left.boxes[0], packedBox(2, 'P-2')] } }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Mark box 2 as packed' }));
  expect(await screen.findByTestId('parcel-code')).toHaveTextContent('P-2');
  const tabs = within(screen.getByRole('navigation', { hidden: true }));
  expect(tabs.getByRole('button', { name: /To pack 0/, hidden: true })).toBeInTheDocument();
  expect(tabs.getByRole('button', { name: /With delivery 1/, hidden: true })).toBeInTheDocument();
});

it('the label page prints every packed box on its own sheet', async () => {
  const o = order({ status: 'packed', boxes: [packedBox(1, 'P-1'), packedBox(2, 'P-2')] });
  renderSeller(<LabelLoader id={o.id} boxId={undefined} shopName="Apex" initialOrder={o} />);
  expect(screen.getAllByRole('region', { name: 'Parcel label' })).toHaveLength(2);
  expect(screen.getByText('Box 2 of 2')).toBeInTheDocument();
  expect(await screen.findByAltText('QR code of P-2')).toBeInTheDocument();
});
