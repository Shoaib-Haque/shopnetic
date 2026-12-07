import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '@shopnetic/auth';
import { PrismaClient } from '@shopnetic/db';
import { currentTermsVersion, ledgerAccounts, postJournal } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { SellerOwnPayoutsService } from './seller-own-payouts.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const HOUR = 3_600_000;

async function rejectsWith(p: Promise<unknown>, status: number, code?: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).status).toBe(status);
  if (code) expect((err as AppError).code).toBe(code);
}

describe.skipIf(!hasDb)('SellerOwnPayoutsService (plan/45 P4 integration)', () => {
  let prisma: PrismaClient;
  let service: SellerOwnPayoutsService;
  const sellerIds: string[] = [];

  beforeAll(() => {
    prisma = new PrismaClient();
    service = new SellerOwnPayoutsService(prisma as never);
  });

  afterAll(async () => {
    // Runs see every seller in the database: hold this test's sellers.
    for (const sellerId of sellerIds) {
      await prisma.sellerPayoutSetting.upsert({
        where: { sellerId },
        create: { sellerId, hold: true, holdReason: 'itest done' },
        update: { hold: true, holdReason: 'itest done' },
      });
    }
    await prisma.$disconnect();
  });

  async function seller(availableMinor: bigint): Promise<{ id: string; actor: Actor }> {
    const stamp = randomUUID().slice(0, 8);
    const account = await prisma.account.create({
      data: { email: `p4-${stamp}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const s = await prisma.seller.create({
      data: {
        accountId: account.id,
        legalName: `P4 Seller ${stamp}`,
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
    return { id: s.id, actor: { accountId: account.id, plane: 'marketplace', grants: [] } };
  }

  it('overview: reasons, reserve only when set, hold reason only while held, bank wait end', async () => {
    const s = await seller(2_500n);
    const now = new Date();
    const first = await service.overview(s.actor, now);
    expect(first.balances.availableMinor).toBe(2_500);
    expect(first.eligible).toBe(false);
    expect(first.reasons).toEqual(
      expect.arrayContaining(['stripe_not_ready', 'terms_not_accepted']),
    );
    expect(first.reserve).toBeNull();
    expect(first.holdReason).toBeNull();
    expect(first.terms).toEqual({
      version: await currentTermsVersion(prisma, now),
      accepted: false,
    });
    expect(new Date(first.nextRunAt).getUTCDay()).toBe(1);

    const changed = new Date(now.getTime() - HOUR);
    await prisma.sellerPayoutSetting.create({
      data: {
        sellerId: s.id,
        hold: true,
        holdReason: 'Checking returns',
        reservePercent: 10,
        reserveDays: 30,
        bankChangedAt: changed,
      },
    });
    const second = await service.overview(s.actor, now);
    expect(second.reserve).toEqual({ percent: 10, days: 30 });
    expect(second.holdReason).toBe('Checking returns');
    expect(second.bankHoldUntil).toBe(new Date(changed.getTime() + 72 * HOUR).toISOString());

    await prisma.sellerPayoutSetting.update({
      where: { sellerId: s.id },
      data: {
        hold: false,
        bankChangedAt: new Date(now.getTime() - 80 * HOUR),
        reservePercent: 0,
        reserveDays: null,
      },
    });
    const third = await service.overview(s.actor, now);
    // A released hold keeps its old reason in the row; the seller no longer sees it.
    expect(third.holdReason).toBeNull();
    expect(third.bankHoldUntil).toBeNull();
    expect(third.reserve).toBeNull();
  });

  it('terms: only the current version; accepting twice keeps the first acceptance (A2)', async () => {
    const s = await seller(0n);
    const version = (await currentTermsVersion(prisma, new Date())) ?? 0;
    expect(version).toBeGreaterThan(0);
    expect((await service.terms(s.actor)).accepted).toBe(false);

    await rejectsWith(
      service.acceptTerms(s.actor, { version: version + 1 }),
      409,
      'PAYOUT_TERMS_OUTDATED',
    );
    const once = await service.acceptTerms(s.actor, { version });
    expect(once).toMatchObject({ version, accepted: true });
    const twice = await service.acceptTerms(s.actor, { version });
    expect(twice.acceptedAt).toBe(once.acceptedAt);
    expect(await prisma.payoutTermsAcceptance.count({ where: { sellerId: s.id } })).toBe(1);
    const row = await prisma.payoutTermsAcceptance.findFirstOrThrow({ where: { sellerId: s.id } });
    expect(row.acceptedBy).toBe(s.actor.accountId);
    expect((await service.overview(s.actor)).reasons).not.toContain('terms_not_accepted');
  });

  it('list: own payouts only, newest first; another seller cursor gives nothing; open failure shown', async () => {
    const a = await seller(0n);
    const b = await seller(0n);
    const make = async (
      sellerId: string,
      minutesAgo: number,
      status: 'sent' | 'failed',
      failureCode: string | null = null,
    ) => {
      const id = randomUUID();
      await prisma.sellerPayout.create({
        data: {
          id,
          sellerId,
          method: 'stripe_transfer',
          amountMinor: 1500n,
          status,
          failureCode,
          idempotencyKey: `payout:${id}`,
          createdAt: new Date(Date.now() - minutesAgo * 60_000),
        },
      });
      return id;
    };
    const older = await make(a.id, 30, 'sent');
    const newer = await make(a.id, 10, 'failed', 'account_invalid');
    const other = await make(b.id, 5, 'sent');

    const page1 = await service.list(a.actor, { limit: 1 });
    expect(page1.items.map((p) => p.id)).toEqual([newer]);
    const page2 = await service.list(a.actor, {
      limit: 1,
      ...(page1.nextCursor ? { cursor: page1.nextCursor } : {}),
    });
    expect(page2.items.map((p) => p.id)).toEqual([older]);
    expect(page2.nextCursor).toBeNull();
    expect(await service.list(a.actor, { limit: 20, cursor: other })).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(JSON.stringify(page1)).not.toContain('createdBy');

    const o = await service.overview(a.actor);
    expect(o.lastFailureCode).toBe('account_invalid');
    expect(o.openMinor).toBe(1500);
  });

  it('an account without a seller profile gets 403', async () => {
    await rejectsWith(
      service.overview({ accountId: randomUUID(), plane: 'marketplace', grants: [] }),
      403,
    );
  });
});
