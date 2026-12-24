import { createHash } from 'node:crypto';
import { Prisma } from '@shopnetic/db';
import type { LedgerTx } from '../ledger/ledger.js';
import { sellerPayoutBalances, type SellerPayoutBalanceSet } from './balances.js';
import type { PayoutEligibilityInput } from './eligibility.js';

/**
 * Journals need a UUID ref; Stripe ids (`trr_…`, `tu_…`) are not UUIDs. This maps one Stripe id
 * to one stable UUID, so posting the same Stripe object twice writes one journal (plan/45 PO-T6,
 * PO-T8). The Stripe id itself goes in the journal description.
 */
export function stripeRefUuid(stripeId: string): string {
  const h = createHash('sha256').update(`stripe:${stripeId}`).digest('hex');
  const variant = ((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(18, 20)}-${h.slice(20, 32)}`;
}

/**
 * One payout change per seller at a time (run, retry, paid outside Stripe): a transaction-scoped
 * advisory lock on the seller.
 */
export async function lockSellerPayouts(tx: LedgerTx, sellerId: string): Promise<void> {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`payout:${sellerId}`}))::text AS locked`,
  );
}

/** Monday 00:00 UTC of the week that holds `now` (the `payout_run` key, PO-T12). */
export function payoutWeekOf(now: Date): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - sinceMonday * 86_400_000);
}

/** The run is due Monday 03:00 UTC (after the 02:30 reconciliation). */
export const PAYOUT_RUN_HOUR_UTC = 3;

export function payoutRunDue(now: Date): boolean {
  const week = payoutWeekOf(now);
  return now.getTime() >= week.getTime() + PAYOUT_RUN_HOUR_UTC * 3_600_000;
}

export interface SellerPayoutState {
  sellerId: string;
  accountId: string;
  stripeAccountRef: string | null;
  balances: SellerPayoutBalanceSet;
  /** Sum of this seller's `pending` and `failed` payout rows: already promised, not yet sent. */
  openMinor: bigint;
  eligibility: PayoutEligibilityInput;
}

/** Highest terms version already in effect; `null` when there are no terms. */
export async function currentTermsVersion(tx: LedgerTx, now: Date): Promise<number | null> {
  const t = await tx.payoutTerms.findFirst({
    where: { effectiveAt: { lte: now } },
    orderBy: { version: 'desc' },
    select: { version: true },
  });
  return t?.version ?? null;
}

/**
 * Reads what `payoutEligibility` needs for one seller. Money already in an open payout row is
 * taken off available, so it is never promised twice (PO-T14, PO-T16).
 */
export async function loadSellerPayoutState(
  tx: LedgerTx,
  sellerId: string,
  now: Date,
): Promise<SellerPayoutState | null> {
  const seller = await tx.seller.findUnique({
    where: { id: sellerId },
    select: {
      id: true,
      accountId: true,
      status: true,
      stripeAccountRef: true,
      stripePayoutsEnabled: true,
    },
  });
  if (!seller) return null;

  const [balances, open, setting, control, termsVersion] = await Promise.all([
    sellerPayoutBalances(tx, sellerId),
    tx.sellerPayout.aggregate({
      where: { sellerId, status: { in: ['pending', 'failed'] } },
      _sum: { amountMinor: true },
    }),
    tx.sellerPayoutSetting.findUnique({
      where: { sellerId },
      select: { hold: true, owedSince: true, bankChangedAt: true, payWhileSuspended: true },
    }),
    tx.payoutControl.findUnique({ where: { id: 1 }, select: { paused: true } }),
    currentTermsVersion(tx, now),
  ]);
  const termsAccepted =
    termsVersion === null
      ? true
      : (await tx.payoutTermsAcceptance.findUnique({
          where: { sellerId_version: { sellerId, version: termsVersion } },
          select: { version: true },
        })) !== null;
  const openMinor = open._sum.amountMinor ?? 0n;

  return {
    sellerId,
    accountId: seller.accountId,
    stripeAccountRef: seller.stripeAccountRef,
    balances,
    openMinor,
    eligibility: {
      sellerStatus: seller.status,
      stripePayoutsEnabled: seller.stripePayoutsEnabled && seller.stripeAccountRef !== null,
      availableMinor: balances.availableMinor - openMinor,
      owedMinor: balances.owedMinor,
      setting,
      paused: control?.paused ?? false,
      termsAccepted,
      now,
    },
  };
}
