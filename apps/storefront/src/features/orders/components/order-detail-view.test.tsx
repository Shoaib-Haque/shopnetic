import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import {
  orderDetailViewSchema,
  trackingStatusSchema,
  type BuyerOrderBox,
  type OrderDetailView,
  type SubOrderView,
} from '@shopnetic/contracts';
import { notify } from '@shopnetic/ui';
import orderMessages from '../../../../messages/en/orders.json';
import cartMessages from '../../../../messages/en/cart.json';
import reviewsMessages from '../../../../messages/en/reviews.json';
import commonMessages from '../../../../messages/en/common.json';

const messages = { ...orderMessages, ...cartMessages, ...commonMessages, ...reviewsMessages };
import { arrivedLines } from '../arrived-lines';
import { OrderDetailView as View } from './order-detail-view';
import { CarrierLine } from './order-boxes';
import { OrderConfirmationView } from './order-confirmation-view';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

const { mockSocket, fetchRealtimeTicketMock } = vi.hoisted(() => ({
  mockSocket: {
    handlers: new Map<string, (data?: unknown) => void>(),
    emit: vi.fn(),
    disconnect: vi.fn(),
    on(event: string, fn: (data?: unknown) => void) {
      this.handlers.set(event, fn);
    },
  },
  fetchRealtimeTicketMock: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => null),
}));

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => mockSocket),
}));

vi.mock('@shopnetic/http-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shopnetic/http-client')>();
  return {
    ...actual,
    fetchRealtimeTicket: fetchRealtimeTicketMock,
    keepTicketFresh: vi.fn(() => () => {}),
  };
});

const uuid = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-11-25T10:00:00.000Z';

function parcel(n: number, over: Partial<SubOrderView> = {}): SubOrderView {
  return {
    boxes: [],
    id: uuid(n),
    kind: 'physical',
    sellerId: uuid(n + 100),
    sellerName: `Shop ${n}`,
    status: 'pending',
    pointsDiscountMinor: 0,
    walletPaidMinor: 0,
    pointsEarned: null,
    itemsSubtotalMinor: 1999,
    shippingMinor: 499,
    taxMinor: 206,
    totalMinor: 2704,
    platformDiscountMinor: 0,
    sellerDiscountMinor: 0,
    shippingDiscountMinor: 0,
    handlingDays: 1,
    shipBy: AT,
    deliverBy: null,
    confirmedAt: null,
    packedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    cancelledAt: null,
    returnedAt: null,
    cancelledBy: null,
    cancelReason: null,
    late: false,
    paymentFailed: false,
    canCancel: true,
    paidNoCancel: false,
    canDispute: false,
    refund: null,
    updatedAt: AT,
    deliveryCode: null,
    lines: [
      {
        id: uuid(n + 200),
        offerId: uuid(1),
        variantId: uuid(1),
        productId: uuid(1),
        title: `Tee ${n}`,
        mediaKey: null,
        qty: 1,
        unitPriceMinor: 1999,
        listUnitPriceMinor: null,
        onSale: false,
        lineTotalMinor: 1999,
        dealDiscountMinor: 0,
        volumeBps: 0,
        taxMinor: 206,
        platformDiscountMinor: 0,
        sellerDiscountMinor: 0,
        campaignPlatformDiscountMinor: 0,
        campaignSellerDiscountMinor: 0,
      },
    ],
    documents: [],
    documentStatus: 'none',
    ...over,
  };
}

function order(subOrders: SubOrderView[], over: Partial<OrderDetailView> = {}): OrderDetailView {
  return orderDetailViewSchema.parse({
    id: uuid(50),
    orderNumber: 'SN-1',
    status: 'placed',
    paymentMethodType: 'card',
    currency: 'USD',
    itemsSubtotalMinor: 1999,
    shippingTotalMinor: 499,
    taxTotalMinor: 206,
    grandTotalMinor: 2704,
    shippingAddress: {
      id: uuid(51),
      accountId: uuid(52),
      fullName: 'Jane Buyer',
      line1: '1 Main St',
      line2: null,
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
      phone: null,
      isDefault: true,
      createdAt: AT,
      updatedAt: AT,
    },
    placedAt: AT,
    subOrders,
    events: [],
    ...over,
  });
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function show(data: OrderDetailView) {
  fetchMock.mockResolvedValueOnce(json({ data }));
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <View locale="en" orderNumber="SN-1" />
    </NextIntlClientProvider>,
  );
  await screen.findByText('Order #SN-1');
}

async function openAndChoose(reason: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Cancel parcel from Shop 1' }));
  const dialog = await screen.findByRole('dialog');
  const select = within(dialog).getByRole('combobox');
  fireEvent.keyDown(select, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: reason }));
  return dialog;
}
const confirm = (dialog: HTMLElement) =>
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel parcel' }));

describe('payment check (plan/55 FR-D3)', () => {
  it('says how long it takes, not why; the buyer can still cancel', async () => {
    await show(order([parcel(1)], { isBeingChecked: true }));
    // The order and its parcel.
    expect(screen.getAllByText('Being checked')).toHaveLength(2);
    expect(screen.queryByText('Waiting for seller')).toBeNull();
    expect(screen.getByTestId('order-check-notice').textContent).toContain(
      'We are checking your order, usually within a day.',
    );
    expect(screen.getByRole('button', { name: 'Cancel parcel from Shop 1' })).toBeTruthy();
  });

  it('nothing on a normal order', async () => {
    await show(order([parcel(1)]));
    expect(screen.queryByTestId('order-check-notice')).toBeNull();
    expect(screen.queryByText('Being checked')).toBeNull();
  });
});

describe('order page', () => {
  it('offers a dispute only where the API allows it', async () => {
    await show(
      order([
        parcel(1, { status: 'delivered', deliveredAt: AT, canCancel: false, canDispute: true }),
        parcel(2, { status: 'delivered', deliveredAt: AT, canCancel: false, canDispute: false }),
      ]),
    );
    expect(screen.getAllByRole('button', { name: 'Open A-to-Z Dispute' })).toHaveLength(1);
  });

  it('each parcel has its own status and the order has the parent status', async () => {
    await show(
      order([parcel(1), parcel(2, { status: 'picked_up', pickedUpAt: AT, canCancel: false })], {
        status: 'partially_shipped',
      }),
    );
    expect(screen.getByText('Partly shipped')).toBeDefined();
    expect(screen.getByText('Waiting for seller')).toBeDefined();
    const current = document.querySelectorAll('[aria-current="step"]');
    expect([...current].map((c) => c.textContent)).toEqual([
      expect.stringContaining('Placed'),
      expect.stringContaining('On its way'),
    ]);
    // Only the first one can be cancelled.
    expect(screen.getAllByRole('button', { name: /Cancel parcel/ })).toHaveLength(1);
  });

  it('cash on delivery: what to pay per parcel, what was paid, nothing for a cancelled one', async () => {
    await show(
      order(
        [
          parcel(1, { status: 'picked_up' }),
          parcel(2, { status: 'delivered', totalMinor: 1500 }),
          parcel(3, { status: 'cancelled', totalMinor: 999 }),
        ],
        { paymentMethodType: 'cod' },
      ),
    );
    expect(screen.getByText(/please have exactly \$27.04 ready/)).toBeDefined();
    expect(screen.getByText('You paid $15.00 in cash.')).toBeDefined();
    expect(screen.getByText('You have nothing to pay for it.')).toBeDefined();
    expect(screen.getByText('Cash on delivery')).toBeDefined();
    expect(screen.queryByText(/\$9.99/)).toBeNull();
  });

  it('a replacement parcel on a cash order: nothing to pay, its code shows (plan/47 RT5)', async () => {
    await show(
      order(
        [
          parcel(1, {
            status: 'picked_up',
            totalMinor: 0,
            replacementOfReturnNumber: 'RT-261214-AAAAAA',
            deliveryCode: '482913',
            canCancel: false,
          }),
        ],
        { paymentMethodType: 'cod' },
      ),
    );
    expect(screen.getByText(/Replacement at no charge: you have nothing to pay/)).toBeDefined();
    expect(screen.queryByText(/please have exactly/)).toBeNull();
    expect(screen.getByText('482913')).toBeDefined();
    expect(screen.queryByRole('button', { name: /Cancel parcel/ })).toBeNull();
  });

  it('cash plus wallet: only the rest is due; a parcel the wallet paid in full shows its code (plan/47 RT4)', async () => {
    await show(
      order(
        [
          parcel(1, { status: 'picked_up', walletPaidMinor: 1000 }),
          parcel(2, { status: 'picked_up', walletPaidMinor: 2704, deliveryCode: '551204' }),
          parcel(3, { status: 'delivered', walletPaidMinor: 2704 }),
        ],
        { paymentMethodType: 'cod' },
      ),
    );
    expect(screen.getByText(/please have exactly \$17.04 ready/)).toBeDefined();
    expect(screen.queryByText(/please have exactly \$27.04 ready/)).toBeNull();
    expect(
      screen.getByText(/Paid with your Shopnetic wallet: you have nothing to pay/),
    ).toBeDefined();
    expect(screen.getByText('551204')).toBeDefined();
    expect(screen.getByText('Paid with your Shopnetic wallet.')).toBeDefined();
    expect(screen.queryByText(/You paid \$0.00 in cash/)).toBeNull();
  });

  it('cancelled, returning, declined and late parcels say what it means', async () => {
    await show(
      order([
        parcel(1, { status: 'cancelled', cancelledBy: 'seller', cancelReason: 'out_of_stock' }),
        parcel(2, {
          status: 'returning',
          refund: { amountMinor: 2160, done: false, walletMinor: 0 },
        }),
        parcel(3, { status: 'packed', paymentFailed: true }),
        parcel(4, { late: true }),
      ]),
    );
    expect(screen.getByText('The seller cancelled this parcel.')).toBeDefined();
    expect(screen.getByText('Reason: out of stock')).toBeDefined();
    expect(screen.getByText(/You are not charged \$27.04/)).toBeDefined();
    expect(screen.getByText('A refund of $21.60 is on its way to your card.')).toBeDefined();
    expect(screen.getByText(/We could not take the payment/)).toBeDefined();
    expect(screen.getByText(/This parcel is late/)).toBeDefined();
    // No steps for the first two.
    expect(screen.getAllByRole('list', { name: 'Parcel progress' })).toHaveLength(2);
  });

  it('points: own parcel row, "given back" on a cancelled parcel, earned on delivery (LP7, CP-D49)', async () => {
    await show(
      order([
        parcel(1, {
          status: 'cancelled',
          cancelledBy: 'buyer',
          platformDiscountMinor: 1500,
          pointsDiscountMinor: 1000,
        }),
        parcel(2, { status: 'delivered', pointsEarned: 45 }),
      ]),
    );
    expect(screen.getByText('Your 1,000 points for this parcel were given back.')).toBeDefined();
    // The code part ($5.00) and the points ($10.00) are separate rows.
    expect(screen.getByText('-$5.00')).toBeDefined();
    expect(screen.getAllByText('Points').length).toBeGreaterThan(0);
    expect(screen.getByText('You earned 45 points with this parcel.')).toBeDefined();
  });

  describe('Shopnetic wallet part (plan/47 RT4)', () => {
    it('a cancelled split parcel: card not charged for the rest only, wallet part back', async () => {
      await show(
        order([parcel(1, { status: 'cancelled', cancelledBy: 'buyer', walletPaidMinor: 1000 })]),
      );
      expect(screen.getByText(/You are not charged \$17.04 for it/)).toBeDefined();
      expect(
        screen.getByText('The $10.00 paid from your Shopnetic wallet went back to your wallet.'),
      ).toBeDefined();
    });

    it('a cancelled cash + wallet parcel: nothing to pay for the rest, wallet part back', async () => {
      await show(
        order([parcel(1, { status: 'cancelled', cancelledBy: 'buyer', walletPaidMinor: 1000 })], {
          paymentMethodType: 'cod',
        }),
      );
      expect(screen.getByText('You have nothing to pay for it.')).toBeDefined();
      expect(
        screen.getByText('The $10.00 paid from your Shopnetic wallet went back to your wallet.'),
      ).toBeDefined();
    });

    it('a cancelled wallet-only parcel: no card text, only the wallet line', async () => {
      await show(
        order([parcel(1, { status: 'cancelled', cancelledBy: 'buyer', walletPaidMinor: 2704 })]),
      );
      expect(screen.queryByText(/You are not charged/)).toBeNull();
      expect(screen.queryByText('You have nothing to pay for it.')).toBeNull();
      expect(
        screen.getByText('The $27.04 paid from your Shopnetic wallet went back to your wallet.'),
      ).toBeDefined();
    });

    it('refunds name the card and wallet parts', async () => {
      await show(
        order([
          parcel(1, {
            status: 'returning',
            refund: { amountMinor: 2160, done: false, walletMinor: 600 },
          }),
          parcel(2, {
            status: 'returned',
            refund: { amountMinor: 2160, done: true, walletMinor: 600 },
          }),
          parcel(3, {
            status: 'returned',
            refund: { amountMinor: 2160, done: true, walletMinor: 2160 },
          }),
        ]),
      );
      expect(
        screen.getByText(
          'A refund of $21.60 is on its way: $15.60 to your card. The $6.00 paid from your Shopnetic wallet is already back in it.',
        ),
      ).toBeDefined();
      expect(
        screen.getByText(
          'We refunded $21.60: $15.60 to your card and $6.00 to your Shopnetic wallet.',
        ),
      ).toBeDefined();
      expect(screen.getByText('We refunded $21.60 to your Shopnetic wallet.')).toBeDefined();
    });

    it('the payment summary shows the wallet part and the card part', async () => {
      await show(order([parcel(1, { walletPaidMinor: 1000 })], { walletPaidMinor: 1000 }));
      expect(screen.getByText('Card and Shopnetic wallet')).toBeDefined();
      expect(screen.getByText('Paid with wallet')).toBeDefined();
      expect(screen.getByText('-$10.00')).toBeDefined();
      expect(screen.getByText('Paid by card')).toBeDefined();
      expect(screen.getByText('$17.04')).toBeDefined();
    });

    it('a wallet-only order says "Shopnetic wallet" and has no card row', async () => {
      await show(order([parcel(1, { walletPaidMinor: 2704 })], { walletPaidMinor: 2704 }));
      expect(screen.getByText('Shopnetic wallet')).toBeDefined();
      expect(screen.queryByText('Card')).toBeNull();
      expect(screen.queryByText('Paid by card')).toBeNull();
    });

    it('the cancel dialog says the wallet part goes back', async () => {
      await show(order([parcel(1, { walletPaidMinor: 1000 })], { walletPaidMinor: 1000 }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel parcel from Shop 1' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog.textContent).toContain(
        'Your card is not charged for this parcel, and the $10.00 paid from your Shopnetic wallet goes back to your wallet.',
      );
    });

    it('the cancel dialog of a wallet-only parcel does not mention the card', async () => {
      await show(order([parcel(1, { walletPaidMinor: 2704 })], { walletPaidMinor: 2704 }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel parcel from Shop 1' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog.textContent).not.toContain('card');
      expect(dialog.textContent).toContain('The $27.04 paid from your Shopnetic wallet goes back');
    });
  });

  it('the history has only the events of that parcel and of the whole order', async () => {
    const event = (n: number, type: string, sub: number | null, payload = {}) => ({
      id: uuid(n),
      subOrderId: sub === null ? null : uuid(sub),
      type,
      payload,
      actorType: null,
      createdAt: AT,
    });
    await show(
      order([parcel(1)], {
        events: [
          event(60, 'placed', null),
          event(61, 'attempt_failed', 1, { reason: 'nobody_home' }),
          event(62, 'delivered', 2),
          event(63, 'something_new', 1),
        ],
      }),
    );
    const rows = screen.getByText('Parcel history').closest('details');
    expect(rows?.textContent).toContain('Order placed');
    expect(rows?.textContent).toContain('Delivery attempt failed: nobody was home');
    expect(rows?.querySelectorAll('li')).toHaveLength(2);
  });

  it('a reason is needed; then the parcel is cancelled in place', async () => {
    const saved = vi.spyOn(notify, 'saved');
    await show(order([parcel(1)]));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel parcel from Shop 1' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Your card is not charged for this parcel.');
    confirm(dialog);
    expect(screen.getByText('Please choose a reason.')).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(within(dialog).getByRole('combobox'), { key: 'Enter' });
    // Not late, so it is not offered.
    expect(await screen.findByRole('option', { name: 'I changed my mind' })).toBeDefined();
    expect(screen.queryByRole('option', { name: 'It is late' })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: 'I changed my mind' }));
    fetchMock.mockResolvedValueOnce(
      json({
        data: order([parcel(1, { status: 'cancelled', cancelledBy: 'buyer', canCancel: false })], {
          status: 'cancelled',
        }),
      }),
    );
    const button = within(dialog).getByRole('button', { name: 'Cancel parcel' });
    // Both before React renders again.
    act(() => {
      button.click();
      button.click();
    });
    await screen.findByText('You cancelled this parcel.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[1] ?? [];
    expect(url).toBe(`/api/orders/SN-1/sub-orders/${uuid(1)}/cancel`);
    expect(JSON.parse(String(init?.body))).toEqual({
      expectedUpdatedAt: AT,
      reason: 'changed_mind',
    });
    expect(saved).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it.each([
    ['CONFLICT', /changed in the meantime/],
    ['INVALID_TRANSITION', /can no longer be cancelled/],
  ])('%s: shows the latest state', async (code, text) => {
    const failed = vi.spyOn(notify, 'error');
    await show(order([parcel(1, { late: true })]));
    const dialog = await openAndChoose('It is late');
    fetchMock
      .mockResolvedValueOnce(json({ error: { code } }, 409))
      .mockResolvedValueOnce(
        json({ data: order([parcel(1, { status: 'picked_up', canCancel: false })]) }),
      );
    confirm(dialog);
    await waitFor(() => expect(failed).toHaveBeenCalledWith(expect.stringMatching(text)));
    expect(screen.queryByRole('button', { name: /Cancel parcel/ })).toBeNull();
  });

  it.each([
    [() => Promise.resolve(json({ error: { code: 'PAYMENT_PENDING' } }, 409)), /being processed/],
    [() => Promise.resolve(json({}, 429)), /Too many requests/],
    [() => Promise.resolve(json({}, 401)), /session has ended/],
    [() => Promise.resolve(new Response('<html>', { status: 500 })), /Something went wrong/],
    [() => Promise.resolve(new Response('{"data":1}')), /Something went wrong/],
    [() => Promise.reject(new TypeError('failed to fetch')), /Something went wrong/],
  ])('a failed cancel keeps the dialog with a plain message (%#)', async (answer, text) => {
    await show(order([parcel(1)]));
    const dialog = await openAndChoose('Other reason');
    fetchMock.mockImplementationOnce(answer);
    confirm(dialog);
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(text);
    expect(within(dialog).getByRole('button', { name: 'Cancel parcel' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('offline: the button is off', async () => {
    await show(order([parcel(1)]));
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    fireEvent(window, new Event('offline'));
    expect(screen.getByRole('button', { name: /Cancel parcel/ })).toHaveProperty('disabled', true);
  });

  it.each([
    [true, /could not load this order/],
    [false, /appear to be offline/],
  ])('load fails (online: %s), retry works', async (onLine, text) => {
    Object.defineProperty(navigator, 'onLine', { value: onLine, configurable: true });
    fetchMock.mockRejectedValueOnce(new TypeError('x'));
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <View locale="en" orderNumber="SN-1" />
      </NextIntlClientProvider>,
    );
    await screen.findByText(text);
    fetchMock.mockResolvedValueOnce(json({ data: order([parcel(1)]) }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Order #SN-1');
  });

  it('refetches on matching order.updated (debounced 1s) and ignores other orderNumber', async () => {
    vi.useFakeTimers();
    mockSocket.handlers.clear();
    fetchRealtimeTicketMock.mockResolvedValueOnce({
      ticket: 'buyer-ticket',
      expiresIn: 60,
      renewWithin: 300,
      realtimeUrl: 'http://localhost:4001',
    });

    fetchMock.mockResolvedValueOnce(json({ data: order([parcel(1, { status: 'pending' })]) }));
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <View locale="en" orderNumber="SN-1" />
      </NextIntlClientProvider>,
    );

    await vi.waitFor(() => {
      expect(mockSocket.handlers.has('order.updated')).toBe(true);
    });

    const initialOrderCalls = fetchMock.mock.calls.length;

    // Different orderNumber -> ignored
    act(() => {
      mockSocket.handlers.get('order.updated')?.({
        orderNumber: 'SN-OTHER',
        subOrderId: uuid(1),
        status: 'confirmed',
      });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    expect(fetchMock).toHaveBeenCalledTimes(initialOrderCalls);

    // Matching orderNumber fired twice within 1s -> debounced to 1 refetch
    fetchMock.mockResolvedValueOnce(json({ data: order([parcel(1, { status: 'confirmed' })]) }));
    act(() => {
      mockSocket.handlers.get('order.updated')?.({
        orderNumber: 'SN-1',
        subOrderId: uuid(1),
        status: 'confirmed',
      });
      mockSocket.handlers.get('order.updated')?.({
        orderNumber: 'SN-1',
        subOrderId: uuid(1),
        status: 'confirmed',
      });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(fetchMock).toHaveBeenCalledTimes(initialOrderCalls + 1);
    vi.useRealTimers();
  });

  it('M2: shows spend tiers and code-only Discounts so visible rows add up to grandTotal', async () => {
    await show(
      order([parcel(1)], {
        itemsSubtotalMinor: 13192,
        discountTotalMinor: 3039, // 600 + 1500 tiers + 939 code
        shippingTotalMinor: 499,
        shippingDiscountTotalMinor: 499,
        taxTotalMinor: 837,
        grandTotalMinor: 10990, // 13192 - 600 - 1500 - 939 + 499 - 499 + 837
        spendTiers: [
          {
            tierId: uuid(10),
            name: 'Apex bundle',
            ownerType: 'seller',
            sellerId: uuid(1),
            sellerName: 'Shop 1',
            discountMinor: 600,
          },
          {
            tierId: uuid(11),
            name: 'Spend more, save more',
            ownerType: 'platform',
            sellerId: null,
            sellerName: null,
            discountMinor: 1500,
          },
        ],
      }),
    );

    expect(screen.getByText('$131.92')).toBeTruthy();
    expect(screen.getByText('Apex bundle')).toBeTruthy();
    expect(screen.getByText('-$6.00')).toBeTruthy();
    expect(screen.getByText('Spend more, save more')).toBeTruthy();
    expect(screen.getByText('-$15.00')).toBeTruthy();
    expect(screen.getByText('-$9.39')).toBeTruthy();
    expect(screen.queryByText('-$30.39')).toBeNull();
    expect(screen.getByText('$109.90')).toBeTruthy();
  });
});

describe('confirmation page', () => {
  it('shows the deal, tier and code rows so the summary adds up to the grand total', async () => {
    const data = order([parcel(1)], {
      itemsSubtotalMinor: 15495,
      discountTotalMinor: 6228, // 3099 deal + 600 + 1500 tiers + 1029 code
      shippingTotalMinor: 0,
      taxTotalMinor: 765,
      grandTotalMinor: 10032, // 15495 - 6228 + 765
      deals: [
        {
          dealId: uuid(12),
          name: 'Apex 3 for 2',
          ownerType: 'seller',
          sellerId: uuid(1),
          sellerName: 'Shop 1',
          buyQty: 2,
          getQty: 1,
          rewardKind: 'free',
          percentBps: null,
          amountMinor: null,
          sets: 1,
          discountMinor: 3099,
        },
      ],
      spendTiers: [
        {
          tierId: uuid(10),
          name: 'Apex bundle',
          ownerType: 'seller',
          sellerId: uuid(1),
          sellerName: 'Shop 1',
          discountMinor: 600,
        },
        {
          tierId: uuid(11),
          name: 'Spend more, save more',
          ownerType: 'platform',
          sellerId: null,
          sellerName: null,
          discountMinor: 1500,
        },
      ],
    });
    fetchMock.mockImplementation(async (input) =>
      String(input).includes('/api/orders/') ? json({ data }) : json({}, 401),
    );
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <OrderConfirmationView locale="en" orderNumber="SN-1" />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('Buy 2, get 1 free')).toBeTruthy();
    expect(screen.getByText('-$30.99')).toBeTruthy();
    expect(screen.getByText('Apex bundle')).toBeTruthy();
    expect(screen.getByText('-$6.00')).toBeTruthy();
    expect(screen.getByText('-$15.00')).toBeTruthy();
    expect(screen.getByText('-$10.29')).toBeTruthy();
    expect(screen.getByText('$100.32')).toBeTruthy();
    // Placed time in the reader's own time zone, as on the order page (not a fixed UTC label).
    const local = new Intl.DateTimeFormat('en', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(AT));
    expect(screen.getByText(`Placed on ${local}`)).toBeTruthy();
    expect(screen.queryByText(/UTC/)).toBeNull();
  });

  it('shows parcel documents (preparing, issued, credit note), download spinner, 409 and offline errors', async () => {
    const invId = uuid(71);
    const cnId = uuid(72);
    const preparingOrder = order(
      [
        parcel(11, { documentStatus: 'preparing', documents: [] }),
        parcel(12, {
          sellerName: 'Beta Shop',
          documentStatus: 'issued',
          documents: [
            {
              id: invId,
              kind: 'invoice',
              number: 'INV-2026-000001',
              issuedAt: AT,
              ready: true,
            },
            {
              id: cnId,
              kind: 'credit_note',
              number: 'CN-2026-000001',
              issuedAt: AT,
              ready: false,
            },
          ],
        }),
      ],
      { orderNumber: 'SN-INV-1', status: 'shipped' },
    );

    let resolveDownload!: (res: Response) => void;
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith(`/documents/${invId}/download`)) {
        return new Promise<Response>((r) => {
          resolveDownload = r;
        });
      }
      return new Response(JSON.stringify({ data: preparingOrder }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchSpy);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const clickedHrefs: string[] = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedHrefs.push(this.getAttribute('href') ?? '');
    });

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <View locale="en" orderNumber="SN-INV-1" />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText('Invoice being prepared')).toBeTruthy();
    expect(screen.getByText('Invoice INV-2026-000001')).toBeTruthy();
    expect(screen.getByText('Credit note CN-2026-000001')).toBeTruthy();
    expect(screen.getByText('Preparing PDF')).toBeTruthy();

    const downloadBtn = screen.getByRole('button', { name: 'Download PDF' });
    fireEvent.click(downloadBtn);
    expect(downloadBtn.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Downloading...')).toBeTruthy();

    resolveDownload(
      new Response(JSON.stringify({ data: { url: 'https://cdn.test/INV-2026-000001.pdf' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await waitFor(() => {
      expect(clickedHrefs).toContain('https://cdn.test/INV-2026-000001.pdf');
    });
    expect(openSpy).not.toHaveBeenCalled();
    clickSpy.mockRestore();

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'DOCUMENT_NOT_READY', status: 409 } }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(
      await screen.findByText('This document is still being prepared. Please try again shortly.'),
    ).toBeTruthy();

    fetchSpy.mockRejectedValueOnce(new TypeError('network down'));
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'You appear to be offline. Check your connection and try again.',
      );
    });
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    openSpy.mockRestore();
  });

  it('lists two boxes with items, status and own code (plan/50 section 4.4)', async () => {
    const box = {
      items: [{ lineId: uuid(201), title: 'Tee 1', qty: 1 }],
      packedAt: AT,
      pickedUpAt: null,
      deliveredAt: null,
      packBy: null,
      late: false,
      cancelledBy: null,
      cancelReason: null,
      refund: null,
      canCancel: false,
      deliveryCode: null,
      way: 'own_staff' as const,
      trackingNo: null,
      trackingUrl: null,
      trackingEvents: [],
    };
    await show(
      order(
        [
          parcel(1, {
            status: 'picked_up',
            deliveryCode: '111111',
            boxes: [
              { ...box, id: uuid(301), boxNo: 1, status: 'picked_up', deliveryCode: '111111' },
              {
                ...box,
                id: uuid(302),
                boxNo: 2,
                status: 'waiting',
                items: [{ lineId: uuid(202), title: 'Case', qty: 3 }],
              },
            ],
          }),
        ],
        {
          events: [
            {
              id: uuid(401),
              subOrderId: uuid(1),
              type: 'picked_up',
              actorType: 'staff',
              payload: { boxNo: 1 },
              createdAt: AT,
            },
          ],
        },
      ),
    );
    expect(screen.getByText('Sent in 2 boxes')).toBeDefined();
    expect(screen.queryByRole('list', { name: 'Parcel progress' })).toBeNull();
    const second = within(screen.getByTestId('box-2'));
    expect(second.getByText('Box 2 of 2')).toBeDefined();
    expect(second.getByText('Being prepared')).toBeDefined();
    expect(second.getByText('3 × Case')).toBeDefined();
    expect(second.queryByText('Delivery code')).toBeNull();
    // Only with its box, not once more for the parcel.
    expect(screen.getAllByText('111111')).toHaveLength(1);
    expect(screen.getByText('Picked up, on its way (box 1)')).toBeDefined();
  });

  describe('one of two boxes (plan/50 SH3)', () => {
    const line = (n: number) => ({ lineId: uuid(200 + n), title: `Tee ${n}`, qty: 1 });
    const box = (n: number, over: Partial<BuyerOrderBox> = {}): BuyerOrderBox => ({
      id: uuid(300 + n),
      boxNo: n,
      status: 'waiting',
      items: [line(n)],
      packedAt: null,
      pickedUpAt: null,
      deliveredAt: null,
      packBy: AT,
      late: false,
      cancelledBy: null,
      cancelReason: null,
      refund: null,
      canCancel: false,
      deliveryCode: null,
      way: 'own_staff',
      trackingNo: null,
      trackingUrl: null,
      trackingEvents: [],
      ...over,
    });
    const part = (second: Partial<BuyerOrderBox>) =>
      parcel(1, {
        status: 'picked_up',
        canCancel: false,
        lines: [...parcel(1).lines, ...parcel(2).lines],
        boxes: [box(1, { status: 'delivered', deliveredAt: AT }), box(2, second)],
      });

    it('cancels only the late box and shows its refund', async () => {
      await show(order([part({ late: true, canCancel: true })]));
      expect(screen.getByText('The seller should have sent it by Nov 25, 2026.')).toBeDefined();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel box 2 from Shop 1' }));
      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByText(/You get the money back for the items in this box/)).toBeDefined();
      fireEvent.keyDown(dialog.getByRole('combobox'), { key: 'Enter' });
      fireEvent.click(await screen.findByRole('option', { name: 'It is late' }));
      fetchMock.mockClear();
      fetchMock.mockResolvedValueOnce(json({ data: order([part({ status: 'cancelled' })]) }));
      const confirm = dialog.getByRole('button', { name: 'Cancel box' });
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
        expectedUpdatedAt: AT,
        reason: 'late',
        boxId: uuid(302),
      });
    });

    it('says who cancelled a box and what is refunded', async () => {
      await show(
        order([
          part({
            status: 'cancelled',
            cancelledBy: 'system',
            cancelReason: 'late',
            refund: { amountMinor: 2165, done: false, walletMinor: 0 },
          }),
        ]),
      );
      const second = within(screen.getByTestId('box-2'));
      expect(
        second.getByText('This box was cancelled because it was not sent in time.'),
      ).toBeDefined();
      expect(second.getByText('A refund of $21.65 is on its way to your card.')).toBeDefined();
      expect(second.queryByRole('button')).toBeNull();
    });

    it('only an item that arrived can be reviewed', async () => {
      await show(order([part({})]));
      expect(screen.getAllByRole('button', { name: 'Write a Product Review' })).toHaveLength(1);
      expect(arrivedLines(part({})).map((l) => [l.id, l.qty])).toEqual([[uuid(201), 1]]);
    });
  });
});

describe('delivered by carrier (plan/50 SH4b)', () => {
  const carrierBox = (n: number, over: Partial<BuyerOrderBox> = {}): BuyerOrderBox => ({
    id: uuid(400 + n),
    boxNo: n,
    status: 'waiting',
    items: [{ lineId: uuid(200 + n), title: `Tee ${n}`, qty: 1 }],
    packedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    packBy: AT,
    late: false,
    cancelledBy: null,
    cancelReason: null,
    refund: null,
    canCancel: false,
    deliveryCode: null,
    way: 'carrier',
    trackingNo: null,
    trackingUrl: null,
    trackingEvents: [],
    ...over,
  });

  it('one carrier box: carrier with tracking, no code or driver text, and why there is no cancel', async () => {
    await show(
      order([
        parcel(1, {
          status: 'packed',
          canCancel: false,
          paidNoCancel: true,
          boxes: [carrierBox(1, { status: 'packed', trackingNo: '9400111899' })],
        }),
      ]),
    );
    expect(screen.getByText('Delivered by carrier · tracking number 9400111899')).toBeDefined();
    expect(screen.queryByText('Delivery code')).toBeNull();
    expect(screen.queryByText(/delivery staff|driver/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /Cancel parcel/ })).toBeNull();
    expect(
      screen.getByText(/Your card was charged when the seller bought the shipping label/),
    ).toBeDefined();
  });

  it('before the label: carrier without tracking, cancel still offered', async () => {
    await show(order([parcel(1, { status: 'confirmed', boxes: [carrierBox(1)] })]));
    expect(screen.getByText('Delivered by carrier')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Cancel parcel from Shop 1' })).toBeDefined();
    expect(screen.queryByText(/Your card was charged/)).toBeNull();
  });

  it('two boxes with different ways: only the carrier box says carrier, the staff box keeps its code', async () => {
    await show(
      order([
        parcel(1, {
          status: 'picked_up',
          canCancel: false,
          boxes: [
            carrierBox(1, { status: 'picked_up', trackingNo: '1Z999' }),
            carrierBox(2, { status: 'picked_up', way: 'own_staff', deliveryCode: '222222' }),
          ],
        }),
      ]),
    );
    const first = within(screen.getByTestId('box-1'));
    const second = within(screen.getByTestId('box-2'));
    expect(first.getByText('Delivered by carrier · tracking number 1Z999')).toBeDefined();
    expect(first.queryByText('Delivery code')).toBeNull();
    expect(second.queryByText(/Delivered by carrier/)).toBeNull();
    expect(second.getByText('222222')).toBeDefined();
  });

  it('a replacement parcel by carrier: nothing to pay, no code text', async () => {
    await show(
      order([
        parcel(1, {
          status: 'confirmed',
          totalMinor: 0,
          replacementOfReturnNumber: 'RT-261214-AAAAAA',
          canCancel: false,
          boxes: [carrierBox(1)],
        }),
      ]),
    );
    expect(screen.getByText('Replacement at no charge: you have nothing to pay.')).toBeDefined();
    expect(screen.queryByText(/delivery code/i)).toBeNull();
    expect(screen.getByText('Delivered by carrier')).toBeDefined();
  });

  it('the confirmation says delivered by carrier', async () => {
    const data = order([parcel(1, { boxes: [carrierBox(1)] })]);
    fetchMock.mockImplementation(async (input) =>
      String(input).includes('/api/orders/') ? json({ data }) : json({}, 401),
    );
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <OrderConfirmationView locale="en" orderNumber="SN-1" />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('Delivered by carrier')).toBeDefined();
  });

  it('carrier tracking: shows no news yet when empty, then live-updates scans newest first without place separator when missing', async () => {
    const initial = order([
      parcel(1, {
        status: 'packed',
        boxes: [
          carrierBox(1, {
            status: 'packed',
            trackingNo: '9400111899',
            trackingUrl: 'https://track.example.com/9400111899',
            trackingEvents: [],
          }),
        ],
      }),
    ]);
    const updated = order([
      parcel(1, {
        status: 'picked_up',
        boxes: [
          carrierBox(1, {
            status: 'picked_up',
            trackingNo: '9400111899',
            trackingUrl: 'https://track.example.com/9400111899',
            trackingEvents: [
              {
                status: 'TRANSIT',
                substatus: 'In transit to destination',
                time: '2026-12-18T12:00:00.000Z',
                city: 'Austin',
                state: 'TX',
                country: 'US',
              },
              {
                status: 'PRE_TRANSIT',
                substatus: null,
                time: '2026-12-18T08:00:00.000Z',
                city: null,
                state: null,
                country: null,
              },
            ],
          }),
        ],
      }),
    ]);
    let calls = 0;
    fetchRealtimeTicketMock.mockResolvedValueOnce({
      ticket: 'buyer-ticket',
      expiresIn: 60,
      renewWithin: 300,
      realtimeUrl: 'http://localhost:4001',
    });
    fetchMock.mockImplementation(async (input) => {
      if (String(input).includes('/api/orders/')) {
        calls += 1;
        return json({ data: calls === 1 ? initial : updated });
      }
      return json({}, 404);
    });
    mockSocket.handlers.clear();

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <View locale="en" orderNumber="SN-1" />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText('No news yet')).toBeDefined();
    const link = screen.getByRole('link', { name: 'Track on carrier site' });
    expect(link.getAttribute('href')).toBe('https://track.example.com/9400111899');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');

    mockSocket.handlers.get('order.updated')?.({
      orderNumber: 'SN-1',
      subOrderId: uuid(101),
      status: 'picked_up',
    });

    await waitFor(
      () => {
        expect(screen.getByText('In transit')).toBeDefined();
      },
      { timeout: 3000 },
    );
    expect(
      Array.from(screen.getByTestId('carrier-tracking').querySelectorAll('p')).find((el) =>
        el.textContent?.includes('Last news'),
      )?.textContent,
    ).toMatch(/Last news: \w{3} \d{1,2}, .*\d:\d\d/);
    const items = screen.getByRole('list', { name: 'Tracking history' }).querySelectorAll('li');
    expect(items.length).toBe(2);
    expect(items[0]?.textContent).toContain('Austin, TX, US');
    expect(items[1]?.textContent).not.toContain(' · ');
    // Live, not polled: one read at load, one after the event, none while the page stays open.
    expect(calls).toBe(2);
    await new Promise((r) => setTimeout(r, 1500));
    expect(calls).toBe(2);
  });

  it('every tracking status has its own text in our words', () => {
    const texts = trackingStatusSchema.options.map((s) => {
      cleanup();
      render(
        <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
          <CarrierLine
            box={{
              way: 'carrier',
              trackingNo: '1Z',
              trackingUrl: null,
              trackingEvents: [
                {
                  status: s,
                  substatus: null,
                  time: '2026-12-18T12:00:00.000Z',
                  city: null,
                  state: null,
                  country: null,
                },
              ],
            }}
            locale="en"
          />
        </NextIntlClientProvider>,
      );
      return screen.getByTestId('carrier-tracking').querySelector('p.font-medium span')
        ?.textContent;
    });
    expect(
      texts.every((t) => typeof t === 'string' && t.length > 0 && !/[A-Z]{2,}_?/.test(t)),
    ).toBe(true);
    expect(new Set(texts).size).toBe(trackingStatusSchema.options.length);
  });
});

describe('digital part (plan/51 DG3)', () => {
  const digital = (over: Partial<SubOrderView> = {}) =>
    parcel(1, { kind: 'digital', shippingMinor: 0, shipBy: null, deliverBy: null, ...over });

  it('a paid digital part is Ready with its items, billed not shipped, and has no parcel steps', async () => {
    const data = order(
      [digital({ status: 'delivered', deliveredAt: AT, confirmedAt: AT, canCancel: false })],
      { shippingTotalMinor: 0, status: 'delivered' },
    );
    fetchMock.mockResolvedValueOnce(json({ data }));
    fetchMock.mockResolvedValueOnce(
      json({
        data: [
          {
            id: uuid(70),
            kind: 'key',
            status: 'active',
            orderNumber: 'SN-1',
            orderLineId: uuid(71),
            unitNo: 1,
            title: 'Cotton Tee Key',
            mediaKey: null,
            sellerName: 'Shop 1',
            releasedAt: AT,
            endsAt: null,
            firstUsedAt: null,
            files: [],
            keyShown: false,
            canRefund: false,
            refundEndsAt: AT,
          },
        ],
      }),
    );
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <View locale="en" orderNumber="SN-1" />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByRole('button', { name: 'Show key' })).toBeTruthy();
    // The order's badge (DG-T3: never "Delivered"), the part's badge and the item's badge.
    expect(screen.getAllByText('Ready')).toHaveLength(3);
    expect(screen.queryByText('Delivered')).toBeNull();
    expect(screen.queryByText('Parcel history')).toBeNull();
    expect(screen.getByText('Digital items')).toBeTruthy();
    expect(screen.getByText('Billing Address')).toBeTruthy();
    expect(screen.getByText('None, digital items only')).toBeTruthy();
    expect(screen.queryByText('Shipping Address')).toBeNull();
    expect(screen.queryByText(/delivery code/i)).toBeNull();
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe('/api/digital/items?orderNumber=SN-1');
  });

  it('a declined charge says the payment was not completed', async () => {
    await show(
      order([
        digital({
          status: 'cancelled',
          cancelledAt: AT,
          cancelledBy: 'system',
          cancelReason: 'capture_failed',
          canCancel: false,
        }),
      ]),
    );
    expect(screen.getByText('Payment not completed. You were not charged.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('the confirmation page names the billing address and the digital part', async () => {
    const data = order([digital({ status: 'delivered', deliveredAt: AT })], {
      shippingTotalMinor: 0,
    });
    fetchMock.mockImplementation(async (input) =>
      String(input).includes('/api/orders/') ? json({ data }) : json({}, 401),
    );
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <OrderConfirmationView locale="en" orderNumber="SN-1" />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('Billing Address')).toBeTruthy();
    expect(screen.getByText('Digital items, ready in My downloads once paid')).toBeTruthy();
    expect(screen.getByText('None, digital items only')).toBeTruthy();
  });

  it('DG4: a case on a digital part is about the item, and points to the refund of unused ones', async () => {
    const data = order([
      digital({ status: 'delivered', deliveredAt: AT, canCancel: false, canDispute: true }),
    ]);
    fetchMock.mockImplementation(async (input) =>
      String(input).includes('/api/digital/') ? json({ data: [] }) : json({ data }),
    );
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <View locale="en" orderNumber="SN-1" />
      </NextIntlClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Open A-to-Z Dispute' }));
    expect(await screen.findByText('Faulty, not working or not as described')).toBeTruthy();
    expect(screen.getByTestId('dispute-digital-hint').textContent).toMatch(/My downloads/);
    expect(screen.queryByTestId('dispute-return-hint')).toBeNull();
    expect(screen.getByPlaceholderText(/the key is not accepted/)).toBeTruthy();
  });
});
