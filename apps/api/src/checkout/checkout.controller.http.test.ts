import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { CheckoutController } from './checkout.controller.js';
import { CheckoutService } from './checkout.service.js';

const buyerActor: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    {
      role: Role.BUYER,
      scopeType: 'self',
      scopeId: null,
      permissions: ROLE_PERMISSIONS[Role.BUYER],
    },
  ],
};

const asBuyer = { actor: buyerActor, audience: STOREFRONT_AUDIENCE };

const checkoutService = {
  placeOrder: vi.fn(async () => ({ isReplay: false, order: { id: randomUUID() } })),
};

let app: HttpApp;

beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: CheckoutController,
      deps: [{ token: CheckoutService, value: checkoutService }],
    },
  ]);
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  checkoutService.placeOrder.mockClear();
});

describe('CheckoutController Idempotency-Key length (RV-67)', () => {
  const sessionId = randomUUID();

  it('rejects Idempotency-Key longer than 128 chars with 400 before calling placeOrder', async () => {
    const res = await app.request('POST', `/checkout/v1/sessions/${sessionId}/place`, {
      ...asBuyer,
      headers: { 'idempotency-key': 'k'.repeat(129) },
      body: {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_test_123',
        expectedGrandTotalMinor: 1000,
      },
    });
    expect(res.status).toBe(400);
    expect(checkoutService.placeOrder).not.toHaveBeenCalled();
  });

  it('rejects blank Idempotency-Key with 400', async () => {
    const res = await app.request('POST', `/checkout/v1/sessions/${sessionId}/place`, {
      ...asBuyer,
      headers: { 'idempotency-key': '   ' },
      body: {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_test_123',
        expectedGrandTotalMinor: 1000,
      },
    });
    expect(res.status).toBe(400);
    expect(checkoutService.placeOrder).not.toHaveBeenCalled();
  });

  it('accepts a 128-character Idempotency-Key', async () => {
    const key = 'k'.repeat(128);
    const res = await app.request('POST', `/checkout/v1/sessions/${sessionId}/place`, {
      ...asBuyer,
      headers: { 'idempotency-key': key },
      body: {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_test_123',
        expectedGrandTotalMinor: 1000,
      },
    });
    expect(res.status).toBe(201);
    expect(checkoutService.placeOrder).toHaveBeenCalledTimes(1);
  });
});
