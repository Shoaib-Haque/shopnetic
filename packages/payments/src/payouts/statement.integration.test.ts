import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { mayUseDatabase } from '../scratch-database.js';
import { ledgerAccounts, type AccountRef } from '../ledger/accounts.js';
import { payoutTransferJournal, type JournalDraft } from '../ledger/journals.js';
import { postJournal } from '../ledger/ledger.js';
import { buildSellerStatement, nextMonthStart, sellersWithStatementActivity } from './statement.js';

const hasDb = mayUseDatabase();
const DAY = 86_400_000;

function move(
  type: JournalDraft['type'],
  refType: string,
  refId: string,
  from: AccountRef,
  to: AccountRef,
  minor: bigint,
): JournalDraft {
  return {
    type,
    refType,
    refId,
    lines: [
      { account: from, debitMinor: minor, creditMinor: 0n },
      { account: to, debitMinor: 0n, creditMinor: minor },
    ],
  };
}

/** The ledger is append-only, so a journal at another time is inserted with its own time. */
async function postAt(prisma: PrismaClient, at: Date, draft: JournalDraft): Promise<void> {
  // Accounts first (a normal post creates them), then the dated copy.
  await prisma.$transaction(async (tx) => {
    const codes = draft.lines.map((l) => l.account.code);
    const accounts = await tx.ledgerAccount.findMany({ where: { code: { in: codes } } });
    const idOf = new Map(accounts.map((a) => [a.code, a.id]));
    const journalId = randomUUID();
    await tx.$executeRaw`INSERT INTO "ledger"."journal" ("id","type","ref_type","ref_id","created_at")
      VALUES (${journalId}::uuid, ${draft.type}::"ledger"."LedgerJournalType", ${draft.refType}, ${draft.refId}::uuid, ${at})`;
    for (const l of draft.lines) {
      await tx.$executeRaw`INSERT INTO "ledger"."entry" ("id","journal_id","account_id","debit_minor","credit_minor","created_at")
        VALUES (${randomUUID()}::uuid, ${journalId}::uuid, ${idOf.get(l.account.code)}::uuid, ${l.debitMinor}, ${l.creditMinor}, ${at})`;
    }
  });
}

describe.skipIf(!hasDb)('seller statement (plan/45 P5 integration)', () => {
  const prisma = getPrismaClient();

  async function sellerWithParcel() {
    const stamp = randomUUID().slice(0, 8);
    const account = await prisma.account.create({
      data: { email: `p5-${stamp}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: account.id,
        legalName: `P5 Seller ${stamp} LLC`,
        country: 'US',
        status: 'approved',
      },
    });
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-P5-${stamp}`,
        accountId: randomUUID(),
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: 'card',
        itemsSubtotalMinor: 2000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 2000n,
        shippingAddress: {},
        subOrders: {
          create: {
            sellerId: seller.id,
            sellerNameSnapshot: 'P5',
            status: 'delivered',
            itemsSubtotalMinor: 2000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 2000n,
            commissionBps: 1000,
            commissionMinor: 200n,
          },
        },
      },
      include: { subOrders: true },
    });
    const subOrderId = order.subOrders[0]?.id ?? '';
    const parcelCode = `P-${stamp.slice(0, 5).toUpperCase()}`;
    await prisma.parcel.create({ data: { subOrderId, parcelCode, status: 'picked_up' } });
    return { sellerId: seller.id, subOrderId, orderNumber: order.orderNumber, parcelCode };
  }

  it('opening + entries = closing for every balance; order, parcel and payout references', async () => {
    const s = await sellerWithParcel();
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const end = nextMonthStart(start);
    const escrow = ledgerAccounts.escrow(s.sellerId);
    const available = ledgerAccounts.sellerAvailable(s.sellerId);
    const reserve = ledgerAccounts.sellerReserve(s.sellerId);
    const owed = ledgerAccounts.sellerReceivable(s.sellerId);
    const clearing = ledgerAccounts.gatewayClearing;

    // This month (now): sale into escrow, release, reserve, owed, payout.
    await prisma.$transaction(async (tx) => {
      await postJournal(tx, move('sale', 'sub_order', s.subOrderId, clearing, escrow, 1800n));
      await postJournal(tx, move('release', 'sub_order', s.subOrderId, escrow, available, 1800n));
    });
    const hold = await prisma.reserveHold.create({
      data: { sellerId: s.sellerId, subOrderId: s.subOrderId, amountMinor: 180n, releaseAt: end },
    });
    await prisma.$transaction((tx) =>
      postJournal(tx, move('reserve_hold', 'reserve_hold', hold.id, available, reserve, 180n)),
    );
    await prisma.$transaction((tx) =>
      postJournal(tx, {
        type: 'chargeback_lost',
        refType: 'chargeback',
        refId: randomUUID(),
        lines: [
          { account: owed, debitMinor: 300n, creditMinor: 0n },
          { account: clearing, debitMinor: 0n, creditMinor: 300n },
        ],
      }),
    );
    const payoutId = randomUUID();
    await prisma.sellerPayout.create({
      data: {
        id: payoutId,
        sellerId: s.sellerId,
        method: 'stripe_transfer',
        amountMinor: 1000n,
        status: 'sent',
        stripeTransferRef: `tr_p5_${payoutId.slice(0, 8)}`,
        idempotencyKey: `payout:${payoutId}`,
      },
    });
    await prisma.$transaction((tx) =>
      postJournal(tx, payoutTransferJournal(payoutId, s.sellerId, 1000n)),
    );

    // Last month (opening) and next month (left out).
    await postAt(
      prisma,
      new Date(start.getTime() - 3 * DAY),
      move('sale', 'sub_order', randomUUID(), clearing, escrow, 500n),
    );
    await postAt(
      prisma,
      new Date(start.getTime() - 1),
      move('release', 'sub_order', randomUUID(), escrow, available, 200n),
    );
    await postAt(
      prisma,
      new Date(end.getTime() + DAY),
      move('sale', 'sub_order', randomUUID(), clearing, escrow, 999n),
    );

    const data = await prisma.$transaction((tx) => buildSellerStatement(tx, s.sellerId, start));
    if (!data) throw new Error('no statement');
    expect(data.opening).toEqual({ escrow: 300n, available: 200n, reserve: 0n, owed: 0n });
    expect(data.change).toEqual({ escrow: 0n, available: 620n, reserve: 180n, owed: 300n });
    expect(data.closing).toEqual({ escrow: 300n, available: 820n, reserve: 180n, owed: 300n });
    for (const b of ['escrow', 'available', 'reserve', 'owed'] as const) {
      expect(data.opening[b] + data.change[b]).toBe(data.closing[b]);
      const sum = data.entries
        .filter((e) => e.bucket === b)
        .reduce((a, e) => a + e.amountMinor, 0n);
      expect(sum).toBe(data.change[b]);
    }
    expect(data.entries.every((e) => e.at >= start && e.at < end)).toBe(true);
    const sale = data.entries.find((e) => e.journalType === 'sale');
    expect(sale).toMatchObject({
      bucket: 'escrow',
      amountMinor: 1800n,
      orderNumber: s.orderNumber,
      parcelCode: s.parcelCode,
    });
    expect(
      data.entries.find((e) => e.journalType === 'reserve_hold' && e.bucket === 'reserve'),
    ).toMatchObject({
      amountMinor: 180n,
      orderNumber: s.orderNumber,
    });
    expect(data.entries.find((e) => e.journalType === 'payout_transfer')).toMatchObject({
      bucket: 'available',
      amountMinor: -1000n,
      reference: `tr_p5_${payoutId.slice(0, 8)}`,
    });
    expect(data.payouts).toHaveLength(1);
    expect(data.legalName).toContain('P5 Seller');

    const active = await sellersWithStatementActivity(prisma, start);
    expect(active).toContain(s.sellerId);
    const lastMonth = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 1));
    expect(await sellersWithStatementActivity(prisma, lastMonth)).toContain(s.sellerId);
    const twoBack = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 2, 1));
    expect(await sellersWithStatementActivity(prisma, twoBack)).not.toContain(s.sellerId);
  });

  it('a seller with no ledger yet gets zeros and no entries; an unknown seller gets null', async () => {
    const s = await sellerWithParcel();
    const start = new Date(Date.UTC(2026, 0, 1));
    const data = await prisma.$transaction((tx) => buildSellerStatement(tx, s.sellerId, start));
    expect(data?.entries).toEqual([]);
    expect(data?.closing).toEqual({ escrow: 0n, available: 0n, reserve: 0n, owed: 0n });
    expect(
      await prisma.$transaction((tx) => buildSellerStatement(tx, randomUUID(), start)),
    ).toBeNull();
  });
});
