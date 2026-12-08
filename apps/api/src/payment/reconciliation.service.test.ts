import { describe, expect, it, vi } from 'vitest';
import { Reflector } from '@nestjs/core';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { AppError } from '../common/app-error.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { buildStripeTestDashboardUrl, ReconciliationService } from './reconciliation.service.js';
import { ReconciliationController } from './reconciliation.controller.js';

function makeActor(permissions: Permission[]): Actor {
  return {
    accountId: '00000000-0000-4000-8000-000000000099',
    plane: 'staff',
    grants: [{ role: Role.ADMIN, scopeType: 'global', scopeId: null, permissions }],
  };
}

describe('ReconciliationService & Controller (S5)', () => {
  it('builds Stripe test-mode dashboard URLs by ref prefix', () => {
    expect(buildStripeTestDashboardUrl('ch_123')).toBe(
      'https://dashboard.stripe.com/test/payments/ch_123',
    );
    expect(buildStripeTestDashboardUrl('re_456')).toBe(
      'https://dashboard.stripe.com/test/refunds/re_456',
    );
    expect(buildStripeTestDashboardUrl('du_789')).toBe(
      'https://dashboard.stripe.com/test/disputes/du_789',
    );
    expect(buildStripeTestDashboardUrl('tax_1Ab')).toBe(
      'https://dashboard.stripe.com/test/tax/transactions/tax_1Ab',
    );
    // A calculation has no dashboard page.
    expect(buildStripeTestDashboardUrl('taxcalc_1Ab')).toBeNull();
    expect(buildStripeTestDashboardUrl('unknown_1')).toBeNull();
    expect(buildStripeTestDashboardUrl(null)).toBeNull();
  });

  it('lists open issues first with filters and resolves order links', async () => {
    const issueId = '00000000-0000-4000-8000-000000000010';
    const captureId = '00000000-0000-4000-8000-000000000020';
    const subOrderId = '00000000-0000-4000-8000-000000000030';
    const orderId = '00000000-0000-4000-8000-000000000040';
    const now = new Date('2026-12-03T02:30:00.000Z');

    const findManyIssues = vi.fn(async () => [
      {
        id: issueId,
        kind: 'amount_mismatch',
        providerRef: 'ch_123',
        ourRef: captureId,
        expectedMinor: 2704n,
        actualMinor: 2600n,
        currency: 'USD',
        day: new Date('2026-12-02T00:00:00.000Z'),
        detectedAt: now,
        resolvedAt: null,
        resolvedBy: null,
        resolvedByAccount: null,
        note: null,
        updatedAt: now,
      },
    ]);

    const prisma = {
      reconciliationIssue: { findMany: findManyIssues },
      paymentCapture: {
        findMany: vi.fn(async () => [{ id: captureId, subOrderId }]),
      },
      paymentRefund: { findMany: vi.fn(async () => []) },
      chargeback: { findMany: vi.fn(async () => []) },
      subOrder: {
        findMany: vi.fn(async () => [
          { id: subOrderId, orderId, order: { orderNumber: 'SN-1001' } },
        ]),
      },
    };
    const audit = { record: vi.fn() };
    const svc = new ReconciliationService(prisma as never, audit as never);

    const res = await svc.list({
      status: 'open',
      kind: 'amount_mismatch',
      day: '2026-12-02',
      limit: 25,
    });
    expect(findManyIssues).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [
          { resolvedAt: { sort: 'asc', nulls: 'first' } },
          { detectedAt: 'desc' },
          { id: 'desc' },
        ],
      }),
    );
    expect(res.items[0]).toMatchObject({
      id: issueId,
      ourRefKind: 'capture',
      orderId,
      orderNumber: 'SN-1001',
      subOrderId,
      expectedMinor: 2704,
      actualMinor: 2600,
      stripeDashboardUrl: 'https://dashboard.stripe.com/test/payments/ch_123',
    });
  });

  it('a tax issue (plan/33 TX-T15) links to its parcel and order', async () => {
    const subOrderId = '00000000-0000-4000-8000-000000000031';
    const orderId = '00000000-0000-4000-8000-000000000041';
    const now = new Date('2026-12-08T09:00:00.000Z');
    const prisma = {
      reconciliationIssue: {
        findMany: vi.fn(async () => [
          {
            id: '00000000-0000-4000-8000-000000000011',
            kind: 'tax_not_recorded',
            providerRef: 'taxcalc_1',
            ourRef: subOrderId,
            expectedMinor: 200n,
            actualMinor: null,
            currency: 'USD',
            day: new Date('2026-12-08T00:00:00.000Z'),
            detectedAt: now,
            resolvedAt: null,
            resolvedBy: null,
            resolvedByAccount: null,
            note: 'TAX_NOT_RECORDED: due since …',
            updatedAt: now,
          },
        ]),
      },
      paymentCapture: { findMany: vi.fn(async () => []) },
      paymentRefund: { findMany: vi.fn(async () => []) },
      chargeback: { findMany: vi.fn(async () => []) },
      subOrder: {
        findMany: vi.fn(async () => [
          { id: subOrderId, orderId, order: { orderNumber: 'SN-1002' } },
        ]),
      },
    };
    const svc = new ReconciliationService(prisma as never, { record: vi.fn() } as never);
    const res = await svc.list({ status: 'open', kind: 'tax_not_recorded', limit: 25 });
    expect(res.items[0]).toMatchObject({
      kind: 'tax_not_recorded',
      ourRefKind: 'sub_order',
      subOrderId,
      orderId,
      orderNumber: 'SN-1002',
      stripeDashboardUrl: null,
    });
  });

  it('resolves an open issue with audit log and rejects a second resolve or stale write with 409', async () => {
    const issueId = '00000000-0000-4000-8000-000000000010';
    const t0 = new Date('2026-12-03T02:30:00.000Z');
    const t1 = new Date('2026-12-03T03:00:00.000Z');
    let resolvedAt: Date | null = null;

    const prisma = {
      paymentCapture: { findMany: vi.fn(async () => []) },
      paymentRefund: { findMany: vi.fn(async () => []) },
      chargeback: { findMany: vi.fn(async () => []) },
      subOrder: { findMany: vi.fn(async () => []) },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          $queryRaw: vi.fn(async () => [
            {
              id: issueId,
              resolvedAt,
              updatedAt: t0,
            },
          ]),
          reconciliationIssue: {
            updateMany: vi.fn(async () => {
              resolvedAt = t1;
              return { count: 1 };
            }),
            findUniqueOrThrow: vi.fn(async () => ({
              id: issueId,
              kind: 'missing_here',
              providerRef: 're_123',
              ourRef: null,
              expectedMinor: null,
              actualMinor: 500n,
              currency: 'USD',
              day: new Date('2026-12-02T00:00:00.000Z'),
              detectedAt: t0,
              resolvedAt: t1,
              resolvedBy: '00000000-0000-4000-8000-000000000099',
              resolvedByAccount: { email: 'admin@shopnetic.test' },
              note: 'Checked in Stripe dashboard',
              updatedAt: t1,
            })),
          },
        }),
      ),
    };
    const audit = { record: vi.fn(async () => undefined) };
    const svc = new ReconciliationService(prisma as never, audit as never);
    const actor = makeActor([Permission.PAYMENT_RECONCILE]);

    const resolved = await svc.resolve(
      issueId,
      { note: 'Checked in Stripe dashboard', expectedUpdatedAt: t0.toISOString() },
      actor,
      { correlationId: 'corr-1' },
    );
    expect(resolved.resolvedAt).toBe(t1.toISOString());
    expect(resolved.resolvedByName).toBe('admin@shopnetic.test');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'payment.reconciliation_resolved',
        targetType: 'reconciliation_issue',
        targetId: issueId,
        reason: 'Checked in Stripe dashboard',
      }),
      expect.any(Object),
    );

    // Second resolve -> 409 CONFLICT
    await expect(
      svc.resolve(issueId, { note: 'Second try', expectedUpdatedAt: t0.toISOString() }, actor, {
        correlationId: 'corr-2',
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('rejects requests without payment:reconcile permission via PermissionGuard', () => {
    const guard = new PermissionGuard(new Reflector());
    const ctxFor = (actor?: Actor) => ({
      getHandler: () => ReconciliationController.prototype.list,
      getClass: () => ReconciliationController,
      switchToHttp: () => ({ getRequest: () => ({ actor, params: {}, query: {}, body: {} }) }),
    });

    expect(() => guard.canActivate(ctxFor(undefined) as never)).toThrow(AppError);
    expect(() => guard.canActivate(ctxFor(makeActor([Permission.LEDGER_READ])) as never)).toThrow(
      AppError,
    );
    expect(guard.canActivate(ctxFor(makeActor([Permission.PAYMENT_RECONCILE])) as never)).toBe(
      true,
    );
  });
});
