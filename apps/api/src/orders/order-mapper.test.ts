import { describe, expect, it } from 'vitest';
import { toOrderDetailView } from './order-mapper.js';

describe('toOrderDetailView events', () => {
  it('hides payment events and internal details from the buyer', () => {
    const at = new Date('2026-11-25T00:00:00Z');
    const event = (type: string) => ({
      id: type,
      subOrderId: null,
      type,
      payload: { code: 'card_declined', condition: 'damaged', note: 'x', reason: 'refused' },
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
      shippingAddress: {},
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
      ['returned', {}],
    ]);
  });
});
