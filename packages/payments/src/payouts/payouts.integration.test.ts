import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { mayUseDatabase } from '../scratch-database.js';
import { ledgerAccounts } from '../ledger/accounts.js';
import { LedgerError } from '../ledger/errors.js';
import { payoutTransferJournal, type JournalDraft } from '../ledger/journals.js';
import { postJournal } from '../ledger/ledger.js';
import { sellerPayoutBalances } from './balances.js';
import { refreshOwedSince } from './owed.js';
import { holdReserveOnRelease, releaseReserveHold } from './reserve.js';

const hasDb = mayUseDatabase();
const DAY = 86_400_000;

/** escrow → available, like releaseJournal does, for a made-up parcel. */
function release(sellerId: string, subOrderId: string, minor: bigint): JournalDraft {
  return {
    type: 'release',
    refType: 'sub_order',
    refId: subOrderId,
    lines: [
      { account: ledgerAccounts.escrow(sellerId), debitMinor: minor, creditMinor: 0n },
      { account: ledgerAccounts.sellerAvailable(sellerId), debitMinor: 0n, creditMinor: minor },
    ],
  };
}

/** The seller owes `minor`: Dr seller_receivable / Cr gateway_clearing (a lost released chargeback). */
function owe(sellerId: string, minor: bigint): JournalDraft {
  return {
    type: 'chargeback_lost',
    refType: 'chargeback',
    refId: randomUUID(),
    lines: [
      { account: ledgerAccounts.sellerReceivable(sellerId), debitMinor: minor, creditMinor: 0n },
      { account: ledgerAccounts.gatewayClearing, debitMinor: 0n, creditMinor: minor },
    ],
  };
}

describe.skipIf(!hasDb)('payouts P1 (integration)', () => {
  const prisma = getPrismaClient();

  it('holds the reserve share at release and gives it back after its days (PO-T3, PO-T4)', async () => {
    const sellerId = randomUUID();
    const subOrderId = randomUUID();
    const t0 = new Date('2026-12-01T10:00:00Z');
    await prisma.sellerPayoutSetting.create({
      data: { sellerId, reservePercent: 10, reserveDays: 14, reserveReason: 'itest' },
    });

    const held = await prisma.$transaction(async (tx) => {
      await postJournal(tx, release(sellerId, subOrderId, 1799n));
      return holdReserveOnRelease(tx, { sellerId, subOrderId, releasedMinor: 1799n, now: t0 });
    });
    expect(held?.amountMinor).toBe(179n);
    expect(held?.releaseAt.toISOString()).toBe(new Date(t0.getTime() + 14 * DAY).toISOString());
    expect(await sellerPayoutBalances(prisma, sellerId)).toEqual({
      escrowMinor: -1799n,
      availableMinor: 1620n,
      reserveMinor: 179n,
      owedMinor: 0n,
      payableMinor: 1620n,
    });

    // A repeat for the same parcel holds nothing more.
    const again = await prisma.$transaction((tx) =>
      holdReserveOnRelease(tx, { sellerId, subOrderId, releasedMinor: 1799n, now: t0 }),
    );
    expect(again).toBeNull();

    // Not due yet; then due; then a second release does nothing.
    const holdId = held?.holdId ?? '';
    const early = new Date(t0.getTime() + 13 * DAY);
    expect(await prisma.$transaction((tx) => releaseReserveHold(tx, holdId, early))).toBe(false);
    const due = new Date(t0.getTime() + 14 * DAY);
    expect(await prisma.$transaction((tx) => releaseReserveHold(tx, holdId, due))).toBe(true);
    expect(await prisma.$transaction((tx) => releaseReserveHold(tx, holdId, due))).toBe(false);

    const b = await sellerPayoutBalances(prisma, sellerId);
    expect(b.availableMinor).toBe(1799n);
    expect(b.reserveMinor).toBe(0n);
    const journals = await prisma.ledgerJournal.findMany({
      where: { refType: 'reserve_hold', refId: holdId },
      select: { type: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(journals.map((j) => j.type)).toEqual(['reserve_hold', 'reserve_release']);
  });

  it('two parallel releases of one slice post one journal', async () => {
    const sellerId = randomUUID();
    const subOrderId = randomUUID();
    const t0 = new Date('2026-12-01T10:00:00Z');
    await prisma.sellerPayoutSetting.create({
      data: { sellerId, reservePercent: 20, reserveDays: 1, reserveReason: 'itest' },
    });
    const held = await prisma.$transaction(async (tx) => {
      await postJournal(tx, release(sellerId, subOrderId, 1000n));
      return holdReserveOnRelease(tx, { sellerId, subOrderId, releasedMinor: 1000n, now: t0 });
    });
    const holdId = held?.holdId ?? '';
    const due = new Date(t0.getTime() + 2 * DAY);
    const results = await Promise.all([
      prisma.$transaction((tx) => releaseReserveHold(tx, holdId, due)),
      prisma.$transaction((tx) => releaseReserveHold(tx, holdId, due)),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await sellerPayoutBalances(prisma, sellerId)).reserveMinor).toBe(0n);
  });

  it('holds nothing without a setting, at 0 %, or when the share rounds to 0', async () => {
    const t0 = new Date('2026-12-01T10:00:00Z');
    const none = randomUUID();
    const zero = randomUUID();
    await prisma.sellerPayoutSetting.create({ data: { sellerId: zero, reservePercent: 0 } });
    const tiny = randomUUID();
    await prisma.sellerPayoutSetting.create({
      data: { sellerId: tiny, reservePercent: 5, reserveDays: 7, reserveReason: 'itest' },
    });
    for (const [sellerId, minor] of [
      [none, 5000n],
      [zero, 5000n],
      [tiny, 19n],
    ] as const) {
      const subOrderId = randomUUID();
      const r = await prisma.$transaction(async (tx) => {
        await postJournal(tx, release(sellerId, subOrderId, minor));
        return holdReserveOnRelease(tx, { sellerId, subOrderId, releasedMinor: minor, now: t0 });
      });
      expect(r).toBeNull();
      expect((await sellerPayoutBalances(prisma, sellerId)).reserveMinor).toBe(0n);
    }
  });

  it('the database refuses a reserve over 50 % or without days', async () => {
    await expect(
      prisma.sellerPayoutSetting.create({
        data: { sellerId: randomUUID(), reservePercent: 51, reserveDays: 7 },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.sellerPayoutSetting.create({ data: { sellerId: randomUUID(), reservePercent: 10 } }),
    ).rejects.toThrow();
  });

  it('owed_since is set once, kept while owed, and cleared when paid back (PO-T11)', async () => {
    const sellerId = randomUUID();
    const t1 = new Date('2026-12-02T00:00:00Z');
    const t2 = new Date('2026-12-09T00:00:00Z');

    await prisma.$transaction(async (tx) => {
      await postJournal(tx, owe(sellerId, 500n));
      await refreshOwedSince(tx, sellerId, t1);
    });
    let s = await prisma.sellerPayoutSetting.findUniqueOrThrow({ where: { sellerId } });
    expect(s.owedSince?.toISOString()).toBe(t1.toISOString());
    const guard = s.updatedAt;

    // More owed later: the oldest date stays, and the admin edit guard does not move.
    await prisma.$transaction(async (tx) => {
      await postJournal(tx, owe(sellerId, 200n));
      await refreshOwedSince(tx, sellerId, t2);
    });
    s = await prisma.sellerPayoutSetting.findUniqueOrThrow({ where: { sellerId } });
    expect(s.owedSince?.toISOString()).toBe(t1.toISOString());
    expect(s.updatedAt.toISOString()).toBe(guard.toISOString());
    expect((await sellerPayoutBalances(prisma, sellerId)).owedMinor).toBe(700n);

    // Paid back in full (the P2 run posts owed_offset): cleared.
    await prisma.$transaction(async (tx) => {
      await postJournal(tx, {
        type: 'owed_offset',
        refType: 'seller_payout',
        refId: randomUUID(),
        lines: [
          { account: ledgerAccounts.gatewayClearing, debitMinor: 700n, creditMinor: 0n },
          { account: ledgerAccounts.sellerReceivable(sellerId), debitMinor: 0n, creditMinor: 700n },
        ],
      });
      await refreshOwedSince(tx, sellerId, t2);
    });
    s = await prisma.sellerPayoutSetting.findUniqueOrThrow({ where: { sellerId } });
    expect(s.owedSince).toBeNull();
  });

  it('new journal types post and are idempotent by reference', async () => {
    const sellerId = randomUUID();
    const payoutId = randomUUID();
    await prisma.$transaction((tx) => postJournal(tx, release(sellerId, randomUUID(), 3000n)));
    const first = await prisma.$transaction((tx) =>
      postJournal(tx, payoutTransferJournal(payoutId, sellerId, 3000n)),
    );
    const second = await prisma.$transaction((tx) =>
      postJournal(tx, payoutTransferJournal(payoutId, sellerId, 3000n)),
    );
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect((await sellerPayoutBalances(prisma, sellerId)).availableMinor).toBe(0n);
    expect(() => payoutTransferJournal(payoutId, sellerId, 0n)).toThrow(LedgerError);
  });

  it('a second Stripe payout for one seller in one run week is refused (PO-T34)', async () => {
    const week = new Date('2026-12-14T00:00:00Z');
    await prisma.payoutRun.upsert({
      where: { week },
      create: { week, status: 'running' },
      update: {},
    });
    const sellerId = randomUUID();
    const row = (key: string) => ({
      runWeek: week,
      sellerId,
      method: 'stripe_transfer' as const,
      amountMinor: 1000n,
      status: 'pending' as const,
      idempotencyKey: key,
    });
    await prisma.sellerPayout.create({ data: row(`itest-${randomUUID()}`) });
    await expect(
      prisma.sellerPayout.create({ data: row(`itest-${randomUUID()}`) }),
    ).rejects.toThrow();
    // Outside Stripe needs a reference and the admin who recorded it.
    await expect(
      prisma.sellerPayout.create({
        data: { ...row(`itest-${randomUUID()}`), runWeek: null, method: 'outside_stripe' },
      }),
    ).rejects.toThrow();
  });

  it('payout terms version 1 and the pause switch row exist', async () => {
    const terms = await prisma.payoutTerms.findUnique({ where: { version: 1 } });
    expect(terms?.body).toContain('draft');
    const control = await prisma.payoutControl.findUnique({ where: { id: 1 } });
    expect(control?.paused).toBe(false);
  });
});
