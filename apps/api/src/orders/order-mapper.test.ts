import { describe, expect, it } from 'vitest';
import { toOrderDetailView } from './order-mapper.js';

const ADDRESS = {
  id: '0193a000-0000-7000-8000-000000000001',
  accountId: '0193a000-0000-7000-8000-000000000002',
  fullName: 'Test Buyer',
  line1: '123 Main St',
  line2: null,
  city: 'Austin',
  state: 'TX',
  postalCode: '78701',
  phone: null,
  country: 'US',
  isDefault: true,
  createdAt: '2026-11-25T00:00:00.000Z',
  updatedAt: '2026-11-25T00:00:00.000Z',
};

describe('toOrderDetailView events', () => {
  it('hides payment events and internal details from the buyer', () => {
    const at = new Date('2026-11-25T00:00:00Z');
    const event = (type: string) => ({
      id: type,
      subOrderId: null,
      type,
      payload: {
        code: 'card_declined',
        condition: 'damaged',
        note: 'x',
        reason: 'refused',
        ...(type === 'returned' ? { boxNo: 2, boxCount: 2 } : {}),
      },
      actorType: 'system' as const,
      createdAt: at,
    });
    const view = toOrderDetailView({
      id: 'o',
      orderNumber: 'SN-1',
      status: 'placed',
      paymentMethodType: 'card',
      currency: 'USD',
      itemsSubtotalMinor: 1n,
      shippingTotalMinor: 0n,
      taxTotalMinor: 0n,
      grandTotalMinor: 1n,
      shippingAddress: ADDRESS,
      placedAt: at,
      subOrders: [],
      events: [
        event('placed'),
        event('payment_captured'),
        event('payment_capture_failed'),
        event('payment_voided'),
        event('payment_refunded'),
        event('confirmed'),
        event('attempt_failed'),
        event('returned'),
      ],
    });
    expect(view.events.map((e) => [e.type, e.payload])).toEqual([
      ['placed', {}],
      ['confirmed', {}],
      ['attempt_failed', { reason: 'refused' }],
      ['returned', { boxNo: 2 }],
    ]);
  });
});

describe('toOrderDetailView wallet part (plan/47 RT4)', () => {
  const at = new Date('2026-12-14T00:00:00Z');
  const sub = (id: string, totalMinor: bigint, walletPaidMinor?: bigint) => ({
    id,
    sellerId: '0193a000-0000-7000-8000-000000000010',
    sellerNameSnapshot: 'Shop',
    status: 'pending' as const,
    itemsSubtotalMinor: totalMinor,
    shippingMinor: 0n,
    taxMinor: 0n,
    totalMinor,
    platformDiscountMinor: 0n,
    sellerDiscountMinor: 0n,
    ...(walletPaidMinor !== undefined ? { walletPaidMinor } : {}),
    handlingDays: 1,
    shipBy: null,
    confirmedAt: null,
    packedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    cancelledAt: null,
    returnedAt: null,
    cancelledBy: null,
    cancelReason: null,
    updatedAt: at,
    lines: [],
  });

  it('per parcel and summed on the order; missing means 0; refund wallet part passed through', () => {
    const view = toOrderDetailView(
      {
        id: 'o',
        orderNumber: 'SN-1',
        status: 'placed',
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 4000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 4000n,
        shippingAddress: ADDRESS,
        placedAt: at,
        subOrders: [sub('s1', 2670n, 1386n), sub('s2', 1000n, 1000n), sub('s3', 330n)],
        events: [],
      },
      {
        codes: new Map<string, string>(),
        paymentFailed: new Set<string>(),
        disputable: new Set<string>(),
        refunds: new Map([['s1', { amountMinor: 1025, done: false, walletMinor: 315 }]]),
      },
    );
    expect(view.walletPaidMinor).toBe(2386);
    expect(view.subOrders.map((s) => s.walletPaidMinor)).toEqual([1386, 1000, 0]);
    expect(view.subOrders[0]?.refund).toEqual({ amountMinor: 1025, done: false, walletMinor: 315 });
  });

  it('a replacement parcel (plan/47 RT5) is never cancellable by the buyer', () => {
    const view = toOrderDetailView(
      {
        id: 'o',
        orderNumber: 'SN-2',
        status: 'placed',
        paymentMethodType: 'cod',
        currency: 'USD',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: ADDRESS,
        placedAt: at,
        subOrders: [
          sub('s1', 1000n),
          {
            ...sub('s2', 0n),
            replacementOf: { returnNumber: 'RT-261214-AAAAAA' },
            parcels: [
              {
                id: 'b1',
                boxNo: 1,
                status: 'picked_up',
                packedAt: at,
                pickedUpAt: at,
                deliveredAt: null,
                packBy: null,
                cancelledBy: null,
                cancelReason: null,
                way: 'own_staff',
                lines: [],
              },
            ],
          },
        ],
        events: [],
      },
      {
        codes: new Map([['b1', '123456']]),
        paymentFailed: new Set<string>(),
        disputable: new Set<string>(),
        refunds: new Map(),
      },
    );
    expect(view.subOrders.map((s) => s.canCancel)).toEqual([true, false]);
    expect(view.subOrders[1]?.deliveryCode).toBe('123456');
  });
});
