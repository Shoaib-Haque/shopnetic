import type { LedgerJournalType, PayoutMethod, SellerPayoutStatus } from '@shopnetic/db';
import { parcelCodesText } from '../boxes/boxes.js';
import type { LedgerTx } from '../ledger/ledger.js';
import { sellerPayoutBalances } from './balances.js';

/**
 * Monthly seller statement data (plan/45 PO-T30). One calendar month in UTC; every balance the
 * seller has with the platform: pending (escrow), available, reserve and owed.
 * Each entry's amount is how much it raised (+) or lowered (−) that balance, so for every
 * balance: opening + sum of the month's entries = closing.
 */
export const STATEMENT_BUCKETS = ['escrow', 'available', 'reserve', 'owed'] as const;
export type StatementBucket = (typeof STATEMENT_BUCKETS)[number];
export type StatementBalances = Record<StatementBucket, bigint>;

const PREFIX: Record<StatementBucket, string> = {
  escrow: 'escrow:',
  available: 'seller_available:',
  reserve: 'seller_reserve:',
  owed: 'seller_receivable:',
};

export interface StatementEntry {
  at: Date;
  bucket: StatementBucket;
  journalType: LedgerJournalType;
  amountMinor: bigint;
  orderNumber: string | null;
  parcelCode: string | null;
  /** Stripe transfer id or bank reference for payout lines. */
  reference: string | null;
}

export interface StatementPayout {
  at: Date;
  amountMinor: bigint;
  method: PayoutMethod;
  status: SellerPayoutStatus;
  stripeTransferRef: string | null;
  reference: string | null;
}

export interface SellerStatementData {
  sellerId: string;
  shopName: string;
  legalName: string;
  /** First day of the month, 00:00 UTC. */
  periodStart: Date;
  /** First day of the next month, 00:00 UTC (not included). */
  periodEnd: Date;
  currency: 'USD';
  opening: StatementBalances;
  closing: StatementBalances;
  /** Sum of the month's entries per balance (closing − opening). */
  change: StatementBalances;
  entries: StatementEntry[];
  payouts: StatementPayout[];
}

/** `YYYY-MM` → first day of that month, UTC. Throws on anything else. */
export function statementMonthStart(month: string): Date {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) throw new Error(`Invalid month "${month}" (expected YYYY-MM).`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
}

export function statementMonthOf(start: Date): string {
  return start.toISOString().slice(0, 7);
}

export function nextMonthStart(start: Date): Date {
  return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
}

/** The month before the one `now` is in (what the job on the 1st builds). */
export function previousMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
}

export function statementKeys(sellerId: string, month: string): { pdfKey: string; csvKey: string } {
  return {
    pdfKey: `statements/${sellerId}/${month}.pdf`,
    csvKey: `statements/${sellerId}/${month}.csv`,
  };
}

function zero(): StatementBalances {
  return { escrow: 0n, available: 0n, reserve: 0n, owed: 0n };
}

function bucketOf(code: string): StatementBucket | null {
  for (const b of STATEMENT_BUCKETS) if (code.startsWith(PREFIX[b])) return b;
  return null;
}

/** Owed is an asset of the platform: it grows with debits. The others grow with credits. */
function signed(bucket: StatementBucket, debit: bigint, credit: bigint): bigint {
  return bucket === 'owed' ? debit - credit : credit - debit;
}

/** Sellers with any ledger entry on their four balances in the month. */
export async function sellersWithStatementActivity(
  tx: LedgerTx,
  periodStart: Date,
): Promise<string[]> {
  const periodEnd = nextMonthStart(periodStart);
  const accounts = await tx.ledgerAccount.findMany({
    where: {
      ownerType: 'seller',
      OR: STATEMENT_BUCKETS.map((b) => ({ code: { startsWith: PREFIX[b] } })),
      entries: { some: { createdAt: { gte: periodStart, lt: periodEnd } } },
    },
    select: { ownerId: true },
  });
  return [
    ...new Set(accounts.map((a) => a.ownerId).filter((id): id is string => id !== null)),
  ].sort();
}

async function statementBalancesAsOf(
  tx: LedgerTx,
  sellerId: string,
  before: Date,
): Promise<StatementBalances> {
  const b = await sellerPayoutBalances(tx, sellerId, { before });
  return {
    escrow: b.escrowMinor,
    available: b.availableMinor,
    reserve: b.reserveMinor,
    owed: b.owedMinor,
  };
}

/** Everything one seller's statement shows; null if the seller does not exist. */
export async function buildSellerStatement(
  tx: LedgerTx,
  sellerId: string,
  periodStart: Date,
): Promise<SellerStatementData | null> {
  const periodEnd = nextMonthStart(periodStart);
  const seller = await tx.seller.findUnique({
    where: { id: sellerId },
    select: { legalName: true, shop: { select: { displayName: true } } },
  });
  if (!seller) return null;

  const accounts = await tx.ledgerAccount.findMany({
    where: { code: { in: STATEMENT_BUCKETS.map((b) => `${PREFIX[b]}${sellerId}`) } },
    select: { id: true, code: true },
  });
  const bucketById = new Map<string, StatementBucket>();
  for (const a of accounts) {
    const b = bucketOf(a.code);
    if (b) bucketById.set(a.id, b);
  }

  const [opening, closing, rows, payouts] = await Promise.all([
    statementBalancesAsOf(tx, sellerId, periodStart),
    statementBalancesAsOf(tx, sellerId, periodEnd),
    bucketById.size === 0
      ? Promise.resolve([])
      : tx.ledgerEntry.findMany({
          where: {
            accountId: { in: [...bucketById.keys()] },
            createdAt: { gte: periodStart, lt: periodEnd },
          },
          select: {
            accountId: true,
            debitMinor: true,
            creditMinor: true,
            createdAt: true,
            journal: { select: { type: true, refType: true, refId: true } },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
    tx.sellerPayout.findMany({
      where: { sellerId, createdAt: { gte: periodStart, lt: periodEnd } },
      select: {
        createdAt: true,
        amountMinor: true,
        method: true,
        status: true,
        stripeTransferRef: true,
        reference: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
  ]);

  // Order and parcel numbers: sub-order journals directly; reserve holds and chargebacks
  // through their sub-order. Payout lines show the transfer id or bank reference.
  const idsOf = (refType: string) => [
    ...new Set(rows.filter((r) => r.journal.refType === refType).map((r) => r.journal.refId)),
  ];
  const [holds, chargebacks, payoutRefs, refunds] = await Promise.all([
    idsOf('reserve_hold').length
      ? tx.reserveHold.findMany({
          where: { id: { in: idsOf('reserve_hold') } },
          select: { id: true, subOrderId: true },
        })
      : Promise.resolve([]),
    idsOf('chargeback').length
      ? tx.chargeback.findMany({
          where: { id: { in: idsOf('chargeback') } },
          select: { id: true, subOrderId: true },
        })
      : Promise.resolve([]),
    idsOf('seller_payout').length
      ? tx.sellerPayout.findMany({
          where: { id: { in: idsOf('seller_payout') } },
          select: { id: true, stripeTransferRef: true, reference: true },
        })
      : Promise.resolve([]),
    // plan/47 RT3, plan/50 SH3: return and box refund journals point at the refund row.
    idsOf('refund').length
      ? tx.paymentRefund.findMany({
          where: { id: { in: idsOf('refund') } },
          select: { id: true, subOrderId: true, returnRequest: { select: { returnNumber: true } } },
        })
      : Promise.resolve([]),
  ]);
  const subOrderOfRef = new Map<string, string>();
  for (const r of rows) {
    if (r.journal.refType === 'sub_order') subOrderOfRef.set(r.journal.refId, r.journal.refId);
  }
  for (const h of holds) subOrderOfRef.set(h.id, h.subOrderId);
  for (const c of chargebacks) subOrderOfRef.set(c.id, c.subOrderId);
  for (const r of refunds) subOrderOfRef.set(r.id, r.subOrderId);
  const returnNumberOf = new Map(refunds.map((r) => [r.id, r.returnRequest?.returnNumber ?? null]));
  const subIds = [...new Set(subOrderOfRef.values())];
  const subs = subIds.length
    ? await tx.subOrder.findMany({
        where: { id: { in: subIds } },
        select: {
          id: true,
          order: { select: { orderNumber: true } },
          parcels: { select: { parcelCode: true }, orderBy: { boxNo: 'asc' } },
        },
      })
    : [];
  const subById = new Map(subs.map((s) => [s.id, s]));
  const payoutRefOf = new Map(
    payoutRefs.map((p) => [p.id, p.stripeTransferRef ?? p.reference ?? null]),
  );

  const change = zero();
  const entries: StatementEntry[] = [];
  for (const r of rows) {
    const bucket = bucketById.get(r.accountId);
    if (!bucket) continue;
    const amountMinor = signed(bucket, r.debitMinor, r.creditMinor);
    change[bucket] += amountMinor;
    const subId = subOrderOfRef.get(r.journal.refId);
    const sub = subId ? subById.get(subId) : undefined;
    entries.push({
      at: r.createdAt,
      bucket,
      journalType: r.journal.type,
      amountMinor,
      orderNumber: sub?.order.orderNumber ?? null,
      parcelCode: sub ? parcelCodesText(sub.parcels) : null,
      reference:
        r.journal.refType === 'seller_payout'
          ? (payoutRefOf.get(r.journal.refId) ?? null)
          : r.journal.refType === 'refund'
            ? (returnNumberOf.get(r.journal.refId) ?? null)
            : null,
    });
  }

  return {
    sellerId,
    shopName: seller.shop?.displayName ?? seller.legalName,
    legalName: seller.legalName,
    periodStart,
    periodEnd,
    currency: 'USD',
    opening,
    closing,
    change,
    entries,
    payouts: payouts.map((p) => ({
      at: p.createdAt,
      amountMinor: p.amountMinor,
      method: p.method,
      status: p.status,
      stripeTransferRef: p.stripeTransferRef,
      reference: p.reference,
    })),
  };
}
