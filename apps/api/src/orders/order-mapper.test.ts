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
      ['returned', {}],
    ]);
  });
});
