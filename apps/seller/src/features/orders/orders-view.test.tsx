import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { SellerOrderDetail, SellerOrderSummary, SellerOrdersPage } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { OrderDetailView } from './order-detail-view';
import { OrderLoader } from './order-loader';
import { OrdersView, type OrdersViewProps } from './orders-view';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const fetchMock = vi.fn<typeof fetch>();

function id(n: number): string {
  return `00000000-0000-4000-8000-00000000000${n}`;
}

function order(n: number, over: Partial<SellerOrderSummary> = {}): SellerOrderSummary {
  return {
    boxes: [],
    id: id(n),
    paymentCheck: false,
    orderNumber: `SN-261125-AAAA0${n}`,
    status: 'pending',
    placedAt: '2026-11-25T08:00:00.000Z',
    shipBy: '2026-11-26T08:00:00.000Z',
    late: false,
    buyerName: 'Jane Buyer',
    buyerCity: 'Austin',
    itemCount: 2,
    firstItemTitle: 'Cotton Tee',
    lineCount: 1,
    itemsSubtotalMinor: 3998,
    platformDiscountMinor: 0,
    sellerDiscountMinor: 0,
    platformShippingDiscountMinor: 0,
    sellerShippingDiscountMinor: 0,
    commissionMinor: 400,
    parcelCode: null,
    paymentFailed: false,
    cancelReason: null,
    returnReason: null,
    updatedAt: '2026-11-25T08:00:00.000Z',
    ...over,
  };
}

function detail(n: number, over: Partial<SellerOrderDetail> = {}): SellerOrderDetail {
  return {
    ...order(n),
    paymentMethodType: 'card',
    cancelledBy: null,
    cancelNote: null,
    lines: [
      {
        id: id(9),
        title: 'Cotton Tee',
        mediaKey: null,
        qty: 2,
        unitPriceMinor: 1999,
        lineTotalMinor: 3998,
        platformDiscountMinor: 0,
        sellerDiscountMinor: 0,
        dealDiscountMinor: 0,
        volumeBps: 0,
        campaignPlatformDiscountMinor: 0,
        campaignSellerDiscountMinor: 0,
      },
    ],
    events: [
      {
        id: id(8),
        type: 'placed',
        actorType: 'buyer',
        boxNo: null,
        createdAt: '2026-11-25T08:00:00.000Z',
      },
    ],
    spendTiers: [],
    deals: [],
    documents: [],
    documentStatus: 'none',
    ...over,
  };
}

const zero = {
  to_confirm: 0,
  to_pack: 0,
  waiting_pickup: 0,
  with_delivery: 0,
  delivered: 0,
  cancelled: 0,
  returned: 0,
};

function page(data: SellerOrderSummary[], over: Partial<SellerOrdersPage> = {}): SellerOrdersPage {
  return { data, nextCursor: null, counts: { ...zero, to_confirm: data.length }, ...over };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
const listBody = (p: SellerOrdersPage) => ({
  data: p.data,
  meta: { requestId: 'r', nextCursor: p.nextCursor, counts: p.counts },
});
const error = (code: string, status: number) => json({ error: { code } }, status);

function deferred() {
  let resolve: (r: Response) => void = () => {};
  const promise = new Promise<Response>((r) => (resolve = r));
  return { promise, resolve };
}

function show(over: Partial<OrdersViewProps> = {}) {
  return renderSeller(
    <OrdersView
      locale="en"
      initialTab="to_confirm"
      initialQuery=""
      initialPage={page([order(1), order(2)])}
      autoAcceptOrders={false}
      {...over}
    />,
  );
}

const tab = (name: RegExp) => within(screen.getByRole('navigation')).getByRole('button', { name });
const row = (n: number) => {
  const li = screen.getByText(`SN-261125-AAAA0${n}`).closest('li');
  if (!li) throw new Error('no row');
  return within(li);
};
const calls = () => fetchMock.mock.calls.map(([u]) => String(u));
const bodyOf = (i: number): unknown => {
  const raw = fetchMock.mock.calls[i]?.[1]?.body;
  return typeof raw === 'string' ? JSON.parse(raw) : undefined;
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  window.history.replaceState(null, '', '/');
});

describe('orders list', () => {
  it('shows rows and counts of the server page without another request', () => {
    show();
    expect(row(1).getByText('2 × Cotton Tee')).toBeInTheDocument();
    expect(row(1).getByText('$39.98')).toBeInTheDocument();
    expect(row(1).getByText(/Jane Buyer, Austin/)).toBeInTheDocument();
    expect(tab(/To confirm 2/)).toHaveAttribute('aria-current', 'page');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('an order in the payment check can only be cancelled (plan/55 FR-D3)', () => {
    show({ initialPage: page([order(1, { paymentCheck: true, shipBy: null })]) });
    expect(screen.getByText('Payment check')).toBeTruthy();
    expect(screen.getByText(/Please do not send anything yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Cancel/ }).length).toBeGreaterThan(0);
  });

  it('marks a late order', () => {
    show({ initialPage: page([order(1, { late: true }), order(2)]) });
    expect(row(1).getByText('Late')).toBeInTheDocument();
    expect(row(2).queryByText('Late')).toBeNull();
  });

  it('a tab change shows the skeleton at once, then its rows, and keeps the URL', async () => {
    const d = deferred();
    fetchMock.mockReturnValueOnce(d.promise);
    show();
    fireEvent.click(tab(/To pack/));
    expect(screen.getByRole('status', { name: 'Loading orders' })).toBeInTheDocument();
    expect(screen.queryByText('SN-261125-AAAA01')).toBeNull();
    d.resolve(json(listBody(page([order(3, { status: 'confirmed' })]))));
    expect(await screen.findByText('SN-261125-AAAA03')).toBeInTheDocument();
    expect(calls()).toEqual(['/api/seller/orders?tab=to_pack']);
    expect(window.location.search).toBe('?tab=to_pack');
  });

  it('drops the answer of an older tab', async () => {
    const slow = deferred();
    fetchMock.mockReturnValueOnce(slow.promise);
    fetchMock.mockResolvedValueOnce(json(listBody(page([order(4, { status: 'packed' })]))));
    show();
    fireEvent.click(tab(/To pack/));
    fireEvent.click(tab(/Waiting for pickup/));
    expect(await screen.findByText('SN-261125-AAAA04')).toBeInTheDocument();
    await act(async () => {
      slow.resolve(json(listBody(page([order(5, { status: 'confirmed' })]))));
      await slow.promise;
    });
    expect(screen.queryByText('SN-261125-AAAA05')).toBeNull();
    expect(screen.getByText('SN-261125-AAAA04')).toBeInTheDocument();
  });

  it('searches once after typing, with an own empty text', async () => {
    fetchMock.mockResolvedValue(json(listBody(page([]))));
    show();
    const input = screen.getByRole('searchbox', { name: 'Search by order number' });
    for (const v of ['S', 'SN', ' SN-9 ']) {
      fireEvent.change(input, { target: { value: v } });
      await act(() => new Promise((r) => setTimeout(r, 60)));
    }
    expect(await screen.findByText('No orders in this tab match "SN-9"')).toBeInTheDocument();
    expect(calls()).toEqual(['/api/seller/orders?tab=to_confirm&q=SN-9']);
  });

  it('has an empty text per tab', () => {
    show({ initialTab: 'delivered', initialPage: page([]) });
    expect(screen.getByText('No delivered orders yet')).toBeInTheDocument();
  });

  it('loads more without repeating a row', async () => {
    fetchMock.mockResolvedValueOnce(json(listBody(page([order(2), order(3)]))));
    show({ initialPage: page([order(1), order(2)], { nextCursor: id(2) }) });
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('SN-261125-AAAA03')).toBeInTheDocument();
    expect(screen.getAllByText('SN-261125-AAAA02')).toHaveLength(1);
    expect(calls()[0]).toContain(`cursor=${id(2)}`);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it.each([
    [() => Promise.reject(new TypeError('x')), /appear to be offline/],
    [() => Promise.resolve(error('INTERNAL', 500)), /Something went wrong/],
    [() => Promise.resolve(error('FORBIDDEN', 403)), /do not have access/],
    [() => Promise.resolve(json({ data: 'broken' })), /Something went wrong/],
  ])('load error %# has its text and Try again works', async (fail, text) => {
    fetchMock.mockImplementationOnce(fail);
    show({ initialPage: null });
    expect(await screen.findByText(text)).toBeInTheDocument();
    fetchMock.mockResolvedValueOnce(json(listBody(page([order(1)]))));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('SN-261125-AAAA01')).toBeInTheDocument();
  });
});

it('scrolls the chosen tab into view', () => {
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
  show({ initialTab: 'returned', initialPage: page([]) });
  expect(scroll.mock.contexts).toContain(tab(/Returned/));
});

describe('confirm and pack', () => {
  it('confirm moves the row without reloading the list', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: detail(1, { status: 'confirmed' }) }));
    show();
    fireEvent.click(row(1).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.queryByText('SN-261125-AAAA01')).toBeNull());
    expect(screen.getByText('SN-261125-AAAA02')).toBeInTheDocument();
    expect(tab(/To confirm 1/)).toBeInTheDocument();
    expect(tab(/To pack 1/)).toBeInTheDocument();
    expect(calls()).toEqual([`/api/seller/orders/${id(1)}/confirm`]);
    expect(bodyOf(0)).toEqual({ expectedUpdatedAt: '2026-11-25T08:00:00.000Z' });
    expect(await screen.findByText('Order SN-261125-AAAA01 confirmed.')).toBeInTheDocument();
  });

  it('pack shows the parcel code', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ data: detail(1, { status: 'packed', parcelCode: 'P-7F3K2' }) }),
    );
    show({ initialTab: 'to_pack', initialPage: page([order(1, { status: 'confirmed' })]) });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as packed' }));
    expect(await screen.findByTestId('parcel-code')).toHaveTextContent('P-7F3K2');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByTestId('parcel-code')).toBeNull());
  });

  it('a waiting parcel shows its code and can only be cancelled', () => {
    show({
      initialTab: 'waiting_pickup',
      initialPage: page([order(1, { status: 'packed', parcelCode: 'P-7F3K2' })]),
    });
    expect(row(1).getByText('P-7F3K2')).toBeInTheDocument();
    expect(row(1).getAllByRole('button')).toHaveLength(1);
    expect(
      row(1).getByRole('link', { name: 'Print label of order SN-261125-AAAA01' }),
    ).toHaveAttribute('href', `/en/orders/${id(1)}/label`);
    expect(screen.queryByText(/Payment declined/)).toBeNull();
  });

  it('a parcel whose payment failed says so and can be cancelled; no label after pickup', () => {
    show({
      initialTab: 'waiting_pickup',
      initialPage: page([
        order(1, { status: 'packed', parcelCode: 'P-7F3K2', paymentFailed: true }),
        order(2, { status: 'picked_up', parcelCode: 'P-7F3K3' }),
      ]),
    });
    expect(row(1).getByText(/Payment declined/)).toBeInTheDocument();
    expect(row(1).getByRole('button', { name: /Cancel order/ })).toBeInTheDocument();
    expect(row(2).queryByRole('link', { name: /Print label/ })).toBeNull();
  });

  it.each(['picked_up', 'delivered', 'returned', 'cancelled'] as const)(
    'no buttons when %s',
    (status) => {
      show({ initialTab: 'delivered', initialPage: page([order(1, { status })]) });
      expect(row(1).queryAllByRole('button')).toHaveLength(0);
    },
  );

  it('two clicks at once send one request and block the other rows', async () => {
    const d = deferred();
    fetchMock.mockReturnValueOnce(d.promise);
    show();
    const button = row(1).getByRole('button', { name: 'Confirm' });
    act(() => {
      button.click();
      button.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(row(2).getByRole('button', { name: 'Confirm' })).toBeDisabled();
    await act(async () => {
      d.resolve(json({ data: detail(1, { status: 'confirmed' }) }));
      await d.promise;
    });
    await waitFor(() => expect(row(2).getByRole('button', { name: 'Confirm' })).toBeEnabled());
  });

  it('409: message, and only that row is read again', async () => {
    fetchMock.mockResolvedValueOnce(error('CONFLICT', 409));
    fetchMock.mockResolvedValueOnce(json({ data: detail(1, { status: 'cancelled' }) }));
    show();
    fireEvent.click(row(1).getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText(/was changed in the meantime/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('SN-261125-AAAA01')).toBeNull());
    expect(tab(/Cancelled 1/)).toBeInTheDocument();
    expect(calls()).toEqual([`/api/seller/orders/${id(1)}/confirm`, `/api/seller/orders/${id(1)}`]);
  });

  it('409 in the same tab replaces the row so that the next try works', async () => {
    const newer = '2026-11-25T09:00:00.000Z';
    fetchMock.mockResolvedValueOnce(error('CONFLICT', 409));
    fetchMock.mockResolvedValueOnce(json({ data: detail(1, { updatedAt: newer }) }));
    fetchMock.mockResolvedValueOnce(json({ data: detail(1, { status: 'confirmed' }) }));
    show();
    fireEvent.click(row(1).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(row(1).getByRole('button', { name: 'Confirm' })).toBeEnabled());
    fireEvent.click(row(1).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(bodyOf(2)).toEqual({ expectedUpdatedAt: newer }));
  });

  it.each([
    ['offline', () => Promise.reject(new TypeError('x')), /appear to be offline/],
    ['500', () => Promise.resolve(error('INTERNAL', 500)), /Something went wrong/],
    ['429', () => Promise.resolve(error('RATE_LIMITED', 429)), /Too many requests/],
    ['payment', () => Promise.resolve(error('PAYMENT_PENDING', 409)), /being processed/],
  ])('%s: message, the row stays and can be tried again', async (_name, fail, text) => {
    fetchMock.mockImplementationOnce(fail);
    show();
    fireEvent.click(row(1).getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(row(1).getByRole('button', { name: 'Confirm' })).toBeEnabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('404 takes the row away', async () => {
    fetchMock.mockResolvedValueOnce(error('ORDER_NOT_FOUND', 404));
    show();
    fireEvent.click(row(1).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.queryByText('SN-261125-AAAA01')).toBeNull());
  });

  it('the last row of a page brings the next rows', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: detail(1, { status: 'confirmed' }) }));
    fetchMock.mockResolvedValueOnce(json(listBody(page([order(5)]))));
    show({ initialPage: page([order(1)], { nextCursor: id(1) }) });
    fireEvent.click(row(1).getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('SN-261125-AAAA05')).toBeInTheDocument();
  });

  it('offline: every action is off', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    show();
    for (const b of row(1).getAllByRole('button')) expect(b).toBeDisabled();
    expect(screen.getByRole('switch')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
  });
});

describe('cancel', () => {
  async function open() {
    show();
    fireEvent.click(row(1).getByRole('button', { name: /Cancel order SN/ }));
    return within(await screen.findByRole('dialog'));
  }
  function choose(name: string) {
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('option', { name }));
  }

  it('needs a reason', async () => {
    const dialog = await open();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel order' }));
    expect(await dialog.findByText('Please choose a reason.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('"other" needs a note that is not only spaces', async () => {
    const dialog = await open();
    choose('Other reason');
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: '   ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel order' }));
    expect(await dialog.findByText('Please say why you cancel.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends reason and trimmed note, then moves the row', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: detail(1, { status: 'cancelled' }) }));
    const dialog = await open();
    choose('Other reason');
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: ' broken box ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel order' }));
    await waitFor(() => expect(screen.queryByText('SN-261125-AAAA01')).toBeNull());
    expect(bodyOf(0)).toEqual({
      expectedUpdatedAt: '2026-11-25T08:00:00.000Z',
      reason: 'other',
      note: 'broken box',
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(tab(/Cancelled 1/)).toBeInTheDocument();
  });

  it('sends no note when it is empty', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: detail(1, { status: 'cancelled' }) }));
    const dialog = await open();
    choose('Wrong price');
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel order' }));
    await waitFor(() => expect(bodyOf(0)).not.toHaveProperty('note'));
  });

  it.each([
    ['Out of stock', 'The items do not go back to your stock.'],
    ['Item damaged', 'The items do not go back to your stock.'],
    ['Wrong price', 'The items go back to your stock.'],
  ])('%s: says what happens to the stock', async (reason, text) => {
    const dialog = await open();
    choose(reason);
    expect(dialog.getByText(text)).toBeInTheDocument();
  });

  it('keeps the dialog and what was typed when it fails', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('x')));
    const dialog = await open();
    choose('Other reason');
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'typed' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel order' }));
    expect(await screen.findByText(/appear to be offline/)).toBeInTheDocument();
    expect(dialog.getByRole('textbox')).toHaveValue('typed');
  });

  it('starts empty for the next order', async () => {
    const dialog = await open();
    choose('Other reason');
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'typed' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Keep order' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(row(2).getByRole('button', { name: /Cancel order SN/ }));
    const next = within(await screen.findByRole('dialog'));
    expect(next.getByRole('textbox')).toHaveValue('');
    expect(next.getByText('Choose a reason')).toBeInTheDocument();
  });
});

describe('auto-accept', () => {
  it('saves, blocks while saving, and says so', async () => {
    const d = deferred();
    fetchMock.mockReturnValueOnce(d.promise);
    show();
    const toggle = screen.getByRole('switch');
    fireEvent.click(toggle);
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    d.resolve(json({ data: { autoAcceptOrders: true } }));
    expect(
      await screen.findByText('New orders are now accepted automatically.'),
    ).toBeInTheDocument();
    expect(bodyOf(0)).toEqual({ autoAcceptOrders: true });
  });

  it('goes back when saving fails', async () => {
    fetchMock.mockResolvedValueOnce(error('INTERNAL', 500));
    show();
    fireEvent.click(screen.getByRole('switch'));
    expect(await screen.findByText(/Something went wrong/)).toBeInTheDocument();
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  });

  it('is hidden when the setting could not be read', () => {
    show({ autoAcceptOrders: null });
    expect(screen.queryByRole('switch')).toBeNull();
  });
});

describe('order detail', () => {
  it.each([
    ['pending', true, true],
    ['confirmed', true, true],
    ['packed', true, false],
    ['picked_up', true, false],
    ['delivered', true, false],
    ['cancelled', false, false],
    ['returning', false, false],
    ['returned', false, false],
  ] as const)('%s: earnings %s, pack-by %s', (status, earnings, packBy) => {
    renderSeller(<OrderDetailView locale="en" initialOrder={detail(1, { status })} />);
    expect(screen.queryByText('You earn') !== null).toBe(earnings);
    expect(screen.queryByText(/Pack by/) !== null).toBe(packBy);
  });

  it('the list hides pack-by after packing too', () => {
    show({ initialPage: page([order(1), order(2, { status: 'cancelled' })]) });
    expect(row(1).getByText(/Pack by/)).toBeInTheDocument();
    expect(row(2).queryByText(/Pack by/)).toBeNull();
  });

  it('shows items, cancel reason and timeline', () => {
    renderSeller(
      <OrderDetailView
        locale="en"
        initialOrder={detail(1, {
          status: 'cancelled',
          cancelReason: 'other',
          cancelNote: 'broken box',
          events: [
            {
              id: id(8),
              type: 'placed',
              actorType: 'buyer',
              boxNo: null,
              createdAt: '2026-11-25T08:00:00.000Z',
            },
            {
              id: id(7),
              type: 'cancelled',
              actorType: 'seller',
              boxNo: null,
              createdAt: '2026-11-25T09:00:00.000Z',
            },
          ],
        })}
      />,
    );
    expect(screen.getByText('2 × $19.99')).toBeInTheDocument();
    expect(screen.getByText('broken box')).toBeInTheDocument();
    expect(screen.getByText(/you/, { selector: 'span span' })).toBeInTheDocument();
  });

  it('lists a seller deal under your discounts and a platform deal in the Shopnetic note (C4)', () => {
    const reward = {
      buyQty: 2,
      getQty: 1,
      rewardKind: 'free' as const,
      percentBps: null,
      amountMinor: null,
    };
    renderSeller(
      <OrderDetailView
        locale="en"
        initialOrder={detail(1, {
          sellerDiscountMinor: 1999,
          platformDiscountMinor: 500,
          lines: [
            {
              id: id(9),
              title: 'Cotton Tee',
              mediaKey: null,
              qty: 3,
              unitPriceMinor: 1999,
              lineTotalMinor: 5997,
              platformDiscountMinor: 0,
              sellerDiscountMinor: 1999,
              dealDiscountMinor: 1999,
              volumeBps: 0,
              campaignPlatformDiscountMinor: 0,
              campaignSellerDiscountMinor: 0,
            },
          ],
          deals: [
            {
              dealId: id(30),
              name: 'Apex 3 for 2',
              ownerType: 'seller',
              sellerId: id(31),
              sellerName: 'Apex',
              ...reward,
              sets: 1,
              discountMinor: 1999,
            },
            {
              dealId: id(32),
              name: 'Tee + pack',
              ownerType: 'platform',
              sellerId: id(31),
              sellerName: 'Apex',
              ...reward,
              rewardKind: 'percent',
              percentBps: 5000,
              buyQty: 1,
              sets: 1,
              discountMinor: 500,
            },
          ],
        })}
      />,
    );
    expect(screen.getByText('Your deal “Apex 3 for 2” (Buy 2, get 1 free)')).toBeInTheDocument();
    expect(screen.getByText('Deal saving $19.99')).toBeInTheDocument();
    expect(screen.getByText(/\$5\.00 Tee \+ pack \(Buy 1, get 1 at 50% off\)/)).toBeInTheDocument();
  });

  it('works out the earnings', () => {
    renderSeller(<OrderDetailView locale="en" initialOrder={detail(1)} />);
    expect(screen.getByText('-$4.00')).toBeInTheDocument();
    expect(screen.getByText('$35.98')).toBeInTheDocument();
  });

  it('shows seller discount in arithmetic and platform discount as a note without minus (M4)', () => {
    renderSeller(
      <OrderDetailView
        locale="en"
        initialOrder={detail(1, {
          itemsSubtotalMinor: 3998,
          sellerDiscountMinor: 500,
          platformDiscountMinor: 169,
          commissionMinor: 340,
        })}
      />,
    );
    expect(screen.getByText('-$5.00')).toBeInTheDocument();
    expect(screen.getByText('-$3.40')).toBeInTheDocument();
    expect(screen.getByText('$31.58')).toBeInTheDocument();
    expect(
      screen.getByText("Shopnetic paid $1.69 of the buyer's discount — not taken from you."),
    ).toBeInTheDocument();
    expect(screen.queryByText('-$1.69')).toBeNull();
  });

  it('hides earnings when no commission was saved', () => {
    renderSeller(
      <OrderDetailView locale="en" initialOrder={detail(1, { commissionMinor: null })} />,
    );
    expect(screen.queryByText('You earn')).toBeNull();
  });

  it('confirm changes the buttons in place', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: detail(1, { status: 'confirmed' }) }));
    renderSeller(<OrderDetailView locale="en" initialOrder={detail(1)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('button', { name: 'Mark as packed' })).toBeInTheDocument();
  });

  it('reads the order itself when the server could not', async () => {
    fetchMock.mockResolvedValueOnce(error('INTERNAL', 502));
    renderSeller(<OrderLoader id={id(1)} locale="en" initialOrder={null} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    fetchMock.mockResolvedValueOnce(json({ data: detail(1) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('SN-261125-AAAA01')).toBeInTheDocument();
  });

  it('an unknown order has no Try again', async () => {
    fetchMock.mockResolvedValueOnce(error('ORDER_NOT_FOUND', 404));
    renderSeller(<OrderLoader id={id(1)} locale="en" initialOrder={null} />);
    expect(await screen.findByText('This order was not found.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('received back', () => {
  const returning = (over: Partial<SellerOrderDetail> = {}) =>
    detail(1, { status: 'returning', returnReason: 'refused', ...over });

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  async function open() {
    fireEvent.click(screen.getByRole('button', { name: /^Received order .* back$/ }));
    return within(await screen.findByRole('dialog'));
  }

  it('asks for the condition, sends it once and moves the order', async () => {
    renderSeller(<OrderDetailView initialOrder={returning()} locale="en" />);
    expect(screen.getByText('Not delivered: refused by the buyer')).toBeTruthy();
    const d = await open();
    fireEvent.click(d.getByRole('button', { name: 'Received back' }));
    expect(d.getByText('Please choose one.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(d.getByLabelText(/Damaged/));
    fetchMock.mockResolvedValueOnce(json({ data: returning({ status: 'returned' }) }));
    const submit = d.getByRole('button', { name: 'Received back' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`/api/seller/orders/${id(1)}/received-back`);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      expectedUpdatedAt: '2026-11-25T08:00:00.000Z',
      condition: 'damaged',
    });
    expect(screen.queryByRole('button', { name: /^Received order/ })).toBeNull();
  });

  it('done in another tab: the latest state is shown', async () => {
    renderSeller(<OrderDetailView initialOrder={returning()} locale="en" />);
    const d = await open();
    fireEvent.click(d.getByLabelText(/Fine/));
    fetchMock
      .mockResolvedValueOnce(error('CONFLICT', 409))
      .mockResolvedValueOnce(json({ data: returning({ status: 'returned' }) }));
    fireEvent.click(d.getByRole('button', { name: 'Received back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: /^Received order/ })).toBeNull();
  });

  it('not for a parcel that is on its way', () => {
    renderSeller(<OrderDetailView initialOrder={detail(1, { status: 'picked_up' })} locale="en" />);
    expect(screen.queryByRole('button', { name: /^Received order/ })).toBeNull();
  });

  it('shows seller free-shipping deduction inside You earn and platform shipping note without minus', () => {
    renderSeller(
      <OrderDetailView
        initialOrder={detail(1, {
          itemsSubtotalMinor: 5000,
          sellerDiscountMinor: 0,
          sellerShippingDiscountMinor: 499,
          platformShippingDiscountMinor: 300,
          commissionMinor: 500,
        })}
        locale="en"
      />,
    );
    expect(screen.getByText('Free shipping you pay')).toBeInTheDocument();
    expect(screen.getByText('-$4.99')).toBeInTheDocument();
    expect(screen.getByText('$40.01')).toBeInTheDocument(); // 5000 - 499 - 500
    expect(
      screen.getByText("Shopnetic paid $3.00 of the buyer's shipping — not taken from you."),
    ).toBeInTheDocument();
  });

  it('shows invoice preparing, document download, and packing slip button only for confirmed+ parcels', async () => {
    const pendingOrder = detail(1, { status: 'pending', documentStatus: 'none', documents: [] });
    renderSeller(<OrderDetailView initialOrder={pendingOrder} locale="en" />);
    expect(screen.queryByRole('button', { name: 'Print packing slip' })).toBeNull();
    cleanup();

    const docId = id(9);
    const issuedOrder = detail(2, {
      status: 'confirmed',
      parcelCode: 'PK-1',
      documentStatus: 'issued',
      documents: [
        {
          id: docId,
          kind: 'invoice',
          number: 'INV-2026-000002',
          issuedAt: '2026-11-25T10:00:00.000Z',
          ready: true,
        },
      ],
    });
    renderSeller(<OrderDetailView initialOrder={issuedOrder} locale="en" />);

    expect(screen.getByText('Invoice INV-2026-000002')).toBeInTheDocument();
    const slipBtn = screen.getByRole('button', { name: 'Print packing slip' });

    let resolveSlip!: (res: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          resolveSlip = r;
        }),
    );
    const createUrlSpy = vi.fn(() => 'blob:slip');
    const revokeSpy = vi.fn();
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrlSpy });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeSpy });

    fireEvent.click(slipBtn);
    expect(slipBtn).toBeDisabled();
    expect(screen.getByText('Preparing slip...')).toBeInTheDocument();

    resolveSlip(
      new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 200,
        headers: {
          'content-type': 'application/pdf',
          'content-disposition': 'attachment; filename="packing-slip-PK-1.pdf"',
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
    expect(revokeSpy).toHaveBeenCalledWith('blob:slip');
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
    expect(screen.getByText('Downloading...')).toBeInTheDocument();
    resolveDoc(
      new Response(JSON.stringify({ data: { url: 'https://cdn.test/seller-inv.pdf' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await waitFor(() => {
      expect(clickedHrefs).toContain('https://cdn.test/seller-inv.pdf');
    });
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
    clickSpy.mockRestore();

    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(
      await screen.findByText('You appear to be offline. Check your connection and try again.'),
    ).toBeInTheDocument();
  });

  it('shows campaign name and platform/seller split on seller order detail', async () => {
    const base = detail(1);
    const detailWithCampaign = {
      ...base,
      platformDiscountMinor: 150,
      sellerDiscountMinor: 350,
      lines: [
        {
          ...base.lines[0]!,
          unitPriceMinor: 2000,
          lineTotalMinor: 2000,
          platformDiscountMinor: 150,
          sellerDiscountMinor: 350,
          campaignEntryId: id(99),
          campaignName: '12.12 Sale',
          campaignPlatformDiscountMinor: 150,
          campaignSellerDiscountMinor: 350,
        },
      ],
    };
    renderSeller(<OrderDetailView initialOrder={detailWithCampaign} locale="en" />);

    expect(
      await screen.findByText('Campaign “12.12 Sale” (Shopnetic $1.50, you $3.50)'),
    ).toBeInTheDocument();
  });
});
