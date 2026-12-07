import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { ledgerAccounts, postJournal } from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { PayoutsAdminService } from './payouts-admin.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const meta = { correlationId: 'itest-p3' };

function actorFor(accountId: string, role: Role): Actor {
  return {
    accountId,
    plane: 'staff',
    grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
  };
}

async function rejectsWith(p: Promise<unknown>, status: number, code?: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).status).toBe(status);
  if (code) expect((err as AppError).code).toBe(code);
}

describe.skipIf(!hasDb)('PayoutsAdminService (plan/45 P3 integration)', () => {
  let prisma: PrismaClient;
  let service: PayoutsAdminService;
  const enqueueRetry = vi.fn(async () => {});
  let admin: Actor;
  let superAdmin: Actor;
  const staffIds: string[] = [];
  const sellerIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaClient();
    for (const role of [Role.ADMIN, Role.SUPER_ADMIN]) {
      const a = await prisma.account.create({
        data: {
          email: `p3-${role}-${randomUUID()}@shopnetic.test`,
          plane: 'staff',
          status: 'active',
        },
      });
      staffIds.push(a.id);
    }
    admin = actorFor(staffIds[0] ?? '', Role.ADMIN);
    superAdmin = actorFor(staffIds[1] ?? '', Role.SUPER_ADMIN);
    service = new PayoutsAdminService(prisma as never, new AuditService(prisma as never), {
      enqueueRetry,
    } as never);
  });

  afterAll(async () => {
    // Never paid by a run (not Stripe ready); hold them anyway so nothing changes later.
    for (const sellerId of sellerIds) {
      await prisma.sellerPayoutSetting.upsert({
        where: { sellerId },
        create: { sellerId, hold: true, holdReason: 'itest done' },
        update: { hold: true, holdReason: 'itest done' },
      });
    }
    await prisma.payoutControl.update({
      where: { id: 1 },
      data: { paused: false, pausedReason: null, pausedBy: null, pausedAt: null },
    });
    await prisma.$disconnect();
  });

  async function seller(availableMinor: bigint) {
    const stamp = randomUUID().slice(0, 8);
    const account = await prisma.account.create({
      data: { email: `p3-seller-${stamp}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const s = await prisma.seller.create({
      data: {
        accountId: account.id,
        legalName: `P3 Seller ${stamp}`,
        country: 'US',
        status: 'approved',
        stripePayoutsEnabled: false,
      },
    });
    sellerIds.push(s.id);
    if (availableMinor > 0n) {
      await prisma.$transaction((tx) =>
        postJournal(tx, {
          type: 'release',
          refType: 'sub_order',
          refId: randomUUID(),
          lines: [
            { account: ledgerAccounts.escrow(s.id), debitMinor: availableMinor, creditMinor: 0n },
            {
              account: ledgerAccounts.sellerAvailable(s.id),
              debitMinor: 0n,
              creditMinor: availableMinor,
            },
          ],
        }),
      );
    }
    return s.id;
  }

  const outboxOf = (sellerId: string) =>
    prisma.sellerOutbox.findMany({
      where: { aggregateId: sellerId, eventType: DomainEvent.SELLER_PAYOUT_CHANGED },
      orderBy: { createdAt: 'asc' },
    });

  it('hold then release: audit rows, seller outbox events, edit guard, no double hold (C2)', async () => {
    const id = await seller(0n);
    const held = await service.setHold(
      id,
      true,
      { reason: 'Many returns', expectedUpdatedAt: null },
      admin,
      meta,
    );
    expect(held.setting.hold).toBe(true);
    expect(held.setting.holdReason).toBe('Many returns');
    expect(held.reasons).toContain('seller_held');

    // Stale guard (the row now exists): 409.
    await rejectsWith(
      service.setHold(id, false, { reason: 'Checked', expectedUpdatedAt: null }, admin, meta),
      409,
    );
    // Holding twice is a conflict, not a second event.
    await rejectsWith(
      service.setHold(
        id,
        true,
        { reason: 'Again', expectedUpdatedAt: held.setting.updatedAt },
        admin,
        meta,
      ),
      409,
    );
    const released = await service.setHold(
      id,
      false,
      { reason: 'Checked', expectedUpdatedAt: held.setting.updatedAt },
      admin,
      meta,
    );
    expect(released.setting.hold).toBe(false);
    expect(released.reasons).not.toContain('seller_held');

    const audits = await prisma.auditEvent.findMany({
      where: { targetType: 'seller', targetId: id },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits.map((a) => a.action)).toEqual(['payout.hold_set', 'payout.hold_released']);
    const events = await outboxOf(id);
    expect(events.map((e) => (e.payload as { kind: string }).kind)).toEqual([
      'held',
      'hold_released',
    ]);
    expect((events[0]?.payload as { reason: string }).reason).toBe('Many returns');
  });

  it('reserve set, then turned off with 0 % (days cleared)', async () => {
    const id = await seller(0n);
    const set = await service.setReserve(
      id,
      { percent: 10, days: 30, reason: 'New seller', expectedUpdatedAt: null },
      admin,
      meta,
    );
    expect(set.setting).toMatchObject({ reservePercent: 10, reserveDays: 30 });
    const off = await service.setReserve(
      id,
      { percent: 0, days: 30, reason: 'Good record', expectedUpdatedAt: set.setting.updatedAt },
      admin,
      meta,
    );
    expect(off.setting).toMatchObject({ reservePercent: 0, reserveDays: null });
    const kinds = (await outboxOf(id)).map(
      (e) => e.payload as { kind: string; reservePercent: number },
    );
    expect(kinds.map((k) => [k.kind, k.reservePercent])).toEqual([
      ['reserve_changed', 10],
      ['reserve_changed', 0],
    ]);
  });

  it('payment outside Stripe: above payable is 422 with the limit, valid posts the journal once (PO-T7)', async () => {
    const id = await seller(2_500n);
    await rejectsWith(
      service.recordOutside(
        id,
        { amountMinor: 2_501, reference: 'WIRE-1', note: null, expectedUpdatedAt: null },
        admin,
        meta,
      ),
      422,
      'PAYOUT_AMOUNT_TOO_HIGH',
    );
    const after = await service.recordOutside(
      id,
      { amountMinor: 2_000, reference: 'WIRE-2', note: 'Paid by bank', expectedUpdatedAt: null },
      admin,
      meta,
    );
    expect(after.balances.availableMinor).toBe(500);
    expect(after.balances.payableMinor).toBe(500);
    expect(after.lastPayouts[0]).toMatchObject({
      method: 'outside_stripe',
      status: 'sent',
      amountMinor: 2_000,
      reference: 'WIRE-2',
      runWeek: null,
    });
    const journals = await prisma.ledgerJournal.count({
      where: { type: 'payout_outside', refId: after.lastPayouts[0]?.id ?? '' },
    });
    expect(journals).toBe(1);
    // The guard moved: a second tab with the old value gets 409.
    await rejectsWith(
      service.recordOutside(
        id,
        { amountMinor: 100, reference: 'WIRE-3', note: null, expectedUpdatedAt: null },
        admin,
        meta,
      ),
      409,
    );
    const kinds = (await outboxOf(id)).map((e) => (e.payload as { kind: string }).kind);
    expect(kinds).toEqual(['outside_recorded']);
  });

  it('pause and resume: guarded, audited, shown in the overview (C3)', async () => {
    const before = await service.overview(superAdmin);
    expect(before.can).toEqual({ manage: true, pause: true });
    expect((await service.overview(admin)).can).toEqual({ manage: true, pause: false });
    if (before.control.paused) {
      await service.setPaused(
        false,
        { reason: 'Reset for test', expectedUpdatedAt: before.control.updatedAt },
        superAdmin,
        meta,
      );
    }
    const fresh = await service.overview(superAdmin);
    const paused = await service.setPaused(
      true,
      { reason: 'Bank holiday', expectedUpdatedAt: fresh.control.updatedAt },
      superAdmin,
      meta,
    );
    expect(paused.control).toMatchObject({ paused: true, pausedReason: 'Bank holiday' });
    expect(paused.control.pausedByName).toContain('@shopnetic.test');
    await rejectsWith(
      service.setPaused(
        true,
        { reason: 'Again', expectedUpdatedAt: fresh.control.updatedAt },
        superAdmin,
        meta,
      ),
      409,
    );
    const resumed = await service.setPaused(
      false,
      { reason: 'Back to normal', expectedUpdatedAt: paused.control.updatedAt },
      superAdmin,
      meta,
    );
    expect(resumed.control.paused).toBe(false);
    const actions = await prisma.auditEvent.findMany({
      where: { targetType: 'payout_control', actorAccountId: superAdmin.accountId },
      orderBy: { createdAt: 'asc' },
      select: { action: true },
    });
    expect(actions.map((a) => a.action).slice(-2)).toEqual(['payout.paused', 'payout.resumed']);
  });

  it('run detail names skipped sellers; retry needs an open row and enqueues the week (C1, PO-T16)', async () => {
    const id = await seller(0n);
    const last = await prisma.payoutRun.aggregate({ _min: { week: true } });
    const week = new Date((last._min.week?.getTime() ?? Date.UTC(2020, 0, 6)) - 7 * 86_400_000);
    const weekKey = week.toISOString().slice(0, 10);
    await prisma.payoutRun.create({
      data: {
        week,
        status: 'done',
        finishedAt: new Date(),
        skipped: 1,
        skippedDetail: [{ sellerId: id, payableMinor: 2500, reasons: ['seller_held'] }],
      },
    });
    const detail = await service.runDetail(weekKey);
    expect(detail.skippedSellers).toEqual([
      expect.objectContaining({
        sellerId: id,
        reasons: ['seller_held'],
        sellerName: expect.stringContaining('P3 Seller'),
      }),
    ]);
    await rejectsWith(service.retryRun(weekKey, admin, meta), 409, 'PAYOUT_NOTHING_TO_RETRY');
    expect(enqueueRetry).not.toHaveBeenCalled();

    const payoutId = randomUUID();
    await prisma.sellerPayout.create({
      data: {
        id: payoutId,
        runWeek: week,
        sellerId: id,
        method: 'stripe_transfer',
        amountMinor: 2500n,
        status: 'failed',
        failureCode: 'platform_balance_low',
        idempotencyKey: `payout:${payoutId}`,
      },
    });
    expect(await service.retryRun(weekKey, admin, meta)).toEqual({ open: 1 });
    expect(enqueueRetry).toHaveBeenCalledWith(weekKey);
    const list = await service.listPayouts({ sellerId: id, status: 'failed', limit: 25 });
    expect(list.items.map((p) => p.id)).toEqual([payoutId]);
    await rejectsWith(service.runDetail('1999-01-04'), 404);
  });
});
