import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import {
  StripePaymentProvider,
  type PaymentProviderRegistry,
  type StripeClient,
} from '@shopnetic/payments';
import { sweepStripeCustomerCleanup } from './stripe-customer-cleanup.js';

function makeRegistry(
  delFn: (id: string) => Promise<Stripe.DeletedCustomer>,
): PaymentProviderRegistry {
  const client: StripeClient = {
    customers: {
      create: vi.fn(),
      del: delFn,
    },
    paymentMethods: {
      attach: vi.fn(),
      detach: vi.fn(),
    },
    paymentIntents: {
      create: vi.fn(),
      retrieve: vi.fn(),
      capture: vi.fn(),
      cancel: vi.fn(),
    },
    refunds: {
      create: vi.fn(),
    },
  };
  const stripe = new StripePaymentProvider(client);
  return {
    primary: 'stripe',
    stripe,
    defaultProvider: () => stripe,
    for: () => stripe,
  };
}

describe('sweepStripeCustomerCleanup', () => {
  it('deletes queued Stripe Customers and sets done_at, treating 404 as done', async () => {
    const now = new Date('2026-12-02T12:00:00Z');
    const delFn = vi.fn(async (id: string) => {
      if (id === 'cus_missing') {
        throw new Stripe.errors.StripeInvalidRequestError({
          message: 'No such customer: cus_missing',
          code: 'resource_missing',
          type: 'invalid_request_error',
        });
      }
      return { id, object: 'customer' as const, deleted: true as const };
    });

    const updated: { id: string; doneAt: Date }[] = [];
    const prisma = {
      stripeCustomerCleanup: {
        findMany: vi.fn(async () => [
          { id: 'c1', customerRef: 'cus_ok', createdAt: new Date(), doneAt: null },
          { id: 'c2', customerRef: 'cus_missing', createdAt: new Date(), doneAt: null },
        ]),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: { doneAt: Date } }) => {
            updated.push({ id: where.id, doneAt: data.doneAt });
            return { id: where.id, customerRef: '', createdAt: new Date(), doneAt: data.doneAt };
          },
        ),
      },
    };

    const res = await sweepStripeCustomerCleanup({
      prisma: prisma as never,
      paymentProviders: makeRegistry(delFn),
      now,
    });

    expect(res).toEqual({ processed: 2, deleted: 2, failed: 0 });
    expect(delFn).toHaveBeenCalledTimes(2);
    expect(updated).toEqual([
      { id: 'c1', doneAt: now },
      { id: 'c2', doneAt: now },
    ]);
  });

  it('leaves done_at null and logs on non-404 Stripe errors so it retries next run', async () => {
    const delFn = vi.fn(async () => {
      throw new Stripe.errors.StripeAPIError({
        message: 'Stripe 500',
        type: 'api_error',
      });
    });

    const updateSpy = vi.fn(async () => ({}));
    const warnSpy = vi.fn();
    const prisma = {
      stripeCustomerCleanup: {
        findMany: vi.fn(async () => [
          { id: 'c3', customerRef: 'cus_err', createdAt: new Date(), doneAt: null, attempts: 0 },
        ]),
        update: updateSpy,
      },
    };

    const res = await sweepStripeCustomerCleanup({
      prisma: prisma as never,
      paymentProviders: makeRegistry(delFn),
      logger: { info: vi.fn(), warn: warnSpy, error: vi.fn() },
    });

    expect(res).toEqual({ processed: 1, deleted: 0, failed: 1 });
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'c3' },
        data: expect.objectContaining({
          attempts: 1,
        }),
      }),
    );
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('S2-L2: queries with attempts < 10 and lastAttemptAt asc, skipping exhausted rows', async () => {
    const delFn = vi.fn(async (id: string) => ({
      id,
      object: 'customer' as const,
      deleted: true as const,
    }));
    let capturedWhere: unknown = null;
    let capturedOrderBy: unknown = null;
    const prisma = {
      stripeCustomerCleanup: {
        findMany: vi.fn(async (args: { where: unknown; orderBy: unknown }) => {
          capturedWhere = args.where;
          capturedOrderBy = args.orderBy;
          return [{ id: 'c4', customerRef: 'cus_fresh', createdAt: new Date(), doneAt: null }];
        }),
        update: vi.fn(async () => ({})),
      },
    };

    const res = await sweepStripeCustomerCleanup({
      prisma: prisma as never,
      paymentProviders: makeRegistry(delFn),
    });

    expect(res).toEqual({ processed: 1, deleted: 1, failed: 0 });
    expect(capturedWhere).toEqual({ doneAt: null, attempts: { lt: 10 } });
    expect(capturedOrderBy).toEqual([
      { lastAttemptAt: { sort: 'asc', nulls: 'first' } },
      { createdAt: 'asc' },
    ]);
  });

  it('is a no-op when Stripe provider is not configured (fake provider)', async () => {
    const findManySpy = vi.fn();
    const res = await sweepStripeCustomerCleanup({
      prisma: { stripeCustomerCleanup: { findMany: findManySpy, update: vi.fn() } } as never,
      paymentProviders: {
        primary: 'fake',
        defaultProvider: () => {
          throw new Error('unused');
        },
        for: () => {
          throw new Error('unused');
        },
      },
    });
    expect(res).toEqual({ processed: 0, deleted: 0, failed: 0 });
    expect(findManySpy).not.toHaveBeenCalled();
  });
});
