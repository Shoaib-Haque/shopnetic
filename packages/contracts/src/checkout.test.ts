import { describe, expect, it } from 'vitest';
import {
  createAddressSchema,
  updateAddressSchema,
  checkoutSessionViewSchema,
  placeOrderSchema,
  orderDetailViewSchema,
  orderSummaryViewSchema,
} from './index.js';

describe('Address contracts', () => {
  it('validates a valid US address', () => {
    const valid = {
      fullName: 'Jane Doe',
      line1: '123 Main St',
      line2: 'Apt 4',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      phone: '+15125550199',
      country: 'US',
      isDefault: true,
    };
    const res = createAddressSchema.safeParse(valid);
    expect(res.success).toBe(true);
  });

  it('rejects invalid state or invalid postal code', () => {
    const invalidState = {
      fullName: 'Jane Doe',
      line1: '123 Main St',
      city: 'Austin',
      state: 'ZZ',
      postalCode: '78701',
    };
    expect(createAddressSchema.safeParse(invalidState).success).toBe(false);

    const invalidZip = {
      fullName: 'Jane Doe',
      line1: '123 Main St',
      city: 'Austin',
      state: 'TX',
      postalCode: 'abcde',
    };
    expect(createAddressSchema.safeParse(invalidZip).success).toBe(false);
  });

  it('requires expectedUpdatedAt on address update', () => {
    const updateWithoutOcc = {
      line1: '456 New St',
    };
    expect(updateAddressSchema.safeParse(updateWithoutOcc).success).toBe(false);

    const updateWithOcc = {
      line1: '456 New St',
      expectedUpdatedAt: new Date().toISOString(),
    };
    expect(updateAddressSchema.safeParse(updateWithOcc).success).toBe(true);
  });
});

describe('Checkout contracts', () => {
  it('validates placeOrderSchema', () => {
    const valid = {
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: 2500,
    };
    expect(placeOrderSchema.safeParse(valid).success).toBe(true);

    const invalid = {
      paymentMethodRef: '',
      expectedGrandTotalMinor: -10,
    };
    expect(placeOrderSchema.safeParse(invalid).success).toBe(false);
  });

  it('validates checkoutSessionViewSchema', () => {
    const session = {
      id: '0193427c-0000-7000-8000-000000000001',
      status: 'open',
      currency: 'USD',
      addressId: null,
      address: null,
      itemsSubtotalMinor: 5000,
      shippingTotalMinor: 599,
      taxTotalMinor: 412,
      grandTotalMinor: 6011,
      cod: 'available',
      holdExpiresAt: null,
      expiresAt: new Date().toISOString(),
      orderId: null,
      groups: [],
      lines: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    expect(checkoutSessionViewSchema.safeParse(session).success).toBe(true);
  });

  it('validates orderDetailViewSchema and orderSummaryViewSchema', () => {
    const detail = {
      id: '0193427c-0000-7000-8000-000000000002',
      orderNumber: 'SN-261119-ABCDEF',
      status: 'placed',
      paymentMethodType: 'card',
      currency: 'USD',
      itemsSubtotalMinor: 5000,
      shippingTotalMinor: 599,
      taxTotalMinor: 412,
      grandTotalMinor: 6011,
      shippingAddress: {
        id: '0193427c-0000-7000-8000-000000000003',
        accountId: '0193427c-0000-7000-8000-000000000004',
        fullName: 'Jane Doe',
        line1: '123 Main St',
        line2: null,
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
        phone: null,
        country: 'US',
        isDefault: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      placedAt: new Date().toISOString(),
      subOrders: [],
      events: [],
    };
    expect(orderDetailViewSchema.safeParse(detail).success).toBe(true);

    const summary = {
      id: '0193427c-0000-7000-8000-000000000002',
      orderNumber: 'SN-261119-ABCDEF',
      status: 'placed',
      currency: 'USD',
      itemsSubtotalMinor: 5000,
      shippingTotalMinor: 599,
      taxTotalMinor: 412,
      grandTotalMinor: 6011,
      itemCount: 2,
      placedAt: new Date().toISOString(),
      sellerNames: ['Shopnetic Retail'],
      itemThumbnails: [],
    };
    expect(orderSummaryViewSchema.safeParse(summary).success).toBe(true);
  });
});
