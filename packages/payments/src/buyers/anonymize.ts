import { Prisma } from '@shopnetic/db';
import {
  anonymizedEmail,
  type AnonymizeBlocker,
  type DisputeStatus,
  type SubOrderStatus,
} from '@shopnetic/contracts';
import type { LedgerTx } from '../ledger/ledger.js';
import { expireAllPoints } from '../points/expiry.js';
import { walletBalance } from '../wallet/wallet.js';

/**
 * GDPR anonymize (plan/43 BM-D3, BM-D10), shared by admin anonymize (api) and the nightly
 * self-serve deletion job (workers). Lives here because it also expires points on the ledger.
 */

/** Parcels that are done: nothing left to cancel or deliver. */
export const FINAL_PARCEL_STATUSES: readonly SubOrderStatus[] = [
  'delivered',
  'cancelled',
  'returned',
];
/** Disputes still being worked on: anonymize waits for them. */
export const OPEN_DISPUTE_STATUSES: readonly DisputeStatus[] = [
  'opened',
  'seller_response_pending',
  'under_review',
];

type Db = Pick<
  LedgerTx,
  'subOrder' | 'disputeCase' | 'seller' | 'walletEntry' | 'walletCashoutRequest'
>;

/** BM-D3: what stops anonymize now (open parcels, open disputes, a seller of their own). */
export async function anonymizeBlockers(db: Db, accountId: string): Promise<AnonymizeBlocker[]> {
  const [parcels, disputes, sellers, wallet] = await Promise.all([
    db.subOrder.count({
      where: { order: { accountId }, status: { notIn: [...FINAL_PARCEL_STATUSES] } },
    }),
    db.disputeCase.count({
      where: { buyerAccountId: accountId, status: { in: [...OPEN_DISPUTE_STATUSES] } },
    }),
    // A closed seller no longer counts: "close the seller first" (BM-D3).
    db.seller.count({ where: { accountId, status: { not: 'closed' }, deletedAt: null } }),
    walletUnsettled(db, accountId),
  ]);
  const out: AnonymizeBlocker[] = [];
  if (parcels > 0) out.push('open_parcels');
  if (disputes > 0) out.push('open_disputes');
  if (sellers > 0) out.push('owns_seller');
  if (wallet) out.push('wallet_not_settled');
  return out;
}

/** plan/47 RT4: money in the wallet or an open cash-out stops anonymize and self-serve deletion. */
export async function walletUnsettled(
  db: Pick<LedgerTx, 'walletEntry' | 'walletCashoutRequest'>,
  accountId: string,
): Promise<boolean> {
  const [balance, open] = await Promise.all([
    walletBalance(db, accountId),
    db.walletCashoutRequest.count({ where: { buyerAccountId: accountId, status: 'requested' } }),
  ]);
  return balance !== 0n || open > 0;
}

/** What one anonymize removed, for the audit row (counts only). */
export interface ClearedCounts {
  addresses: number;
  orders: number;
  sessions: number;
  pointsExpired: number;
}

/**
 * BM-D3: the clearing step. Runs inside the caller's transaction with the account row already
 * locked; the caller checks `anonymizeBlockers` first and writes the audit row.
 */
export async function clearBuyerData(tx: LedgerTx, accountId: string): Promise<ClearedCounts> {
  const now = new Date();
  await tx.account.update({
    where: { id: accountId },
    data: {
      email: anonymizedEmail(accountId),
      phone: null,
      status: 'anonymized',
      buyerStatus: 'anonymized',
      buyerStatusChangedAt: now,
      deletionDueAt: null,
      deletionWaitNotifiedAt: null,
      // plan/33 TX-T17: the reason can hold a certificate number. The audit rows stay.
      taxExemptReason: null,
      taxExemptUntil: null,
      taxExemptSetBy: null,
      taxExemptSetAt: null,
    },
  });
  await tx.credential.deleteMany({ where: { accountId } });
  await tx.emailVerification.deleteMany({ where: { accountId } });
  await tx.totpSecret.deleteMany({ where: { accountId } });
  await tx.recoveryCode.deleteMany({ where: { accountId } });
  const sessions = await tx.session.deleteMany({ where: { accountId } });
  await tx.pushSubscription.deleteMany({ where: { accountId } });
  await tx.notificationPreference.deleteMany({ where: { accountId } });
  await tx.notification.deleteMany({ where: { accountId } });
  const addresses = await tx.address.deleteMany({ where: { accountId } });
  await tx.cart.deleteMany({ where: { accountId } });
  await tx.savedItem.deleteMany({ where: { accountId } });
  // Order snapshots keep city, state, postal code and country (tax and legal records).
  const orders = await tx.$executeRaw(
    Prisma.sql`UPDATE "orders"."order"
               SET "shipping_address" = "shipping_address"
                 || jsonb_build_object('fullName', '', 'line1', '', 'line2', null, 'phone', null)
               WHERE "account_id" = ${accountId}::uuid AND jsonb_typeof("shipping_address") = 'object'`,
  );
  await tx.$executeRaw(
    Prisma.sql`UPDATE "orders"."checkout_session"
               SET "address_id" = NULL,
                   "address_snapshot" = CASE WHEN jsonb_typeof("address_snapshot") = 'object'
                     THEN "address_snapshot"
                       || jsonb_build_object('fullName', '', 'line1', '', 'line2', null, 'phone', null)
                     ELSE "address_snapshot" END
               WHERE "account_id" = ${accountId}::uuid`,
  );
  await tx.savedCard.deleteMany({ where: { accountId } });
  const stripeCustomer = await tx.stripeCustomer.findUnique({
    where: { accountId },
    select: { customerRef: true },
  });
  if (stripeCustomer) {
    await tx.stripeCustomerCleanup.upsert({
      where: { customerRef: stripeCustomer.customerRef },
      create: { customerRef: stripeCustomer.customerRef },
      update: {},
    });
    await tx.stripeCustomer.delete({ where: { accountId } });
  }
  const pointsExpired = await expireAllPoints(tx, accountId);
  return { addresses: addresses.count, orders, sessions: sessions.count, pointsExpired };
}
