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
  messagingAttachments: number;
}

/**
 * plan/48 MS-P3: the stored files behind a buyer's message attachments. Read them in the same
 * transaction before `clearBuyerData` deletes the rows; delete the files after the commit.
 */
export async function collectBuyerMessagingAttachmentKeys(
  tx: LedgerTx,
  accountId: string,
): Promise<string[]> {
  const rows = await tx.messageAttachment.findMany({
    where: { message: { senderAccountId: accountId } },
    select: { storageKey: true },
  });
  return rows.map((r) => r.storageKey);
}

/**
 * Deletes those files after the commit, each tried up to three times (the rows are gone, so nothing
 * retries later). Returns how many could not be deleted; the caller logs the count, never the keys.
 */
export async function deleteBuyerMessagingFiles(
  storage: { deleteFile(key: string): Promise<boolean> },
  keys: readonly string[],
): Promise<number> {
  let failed = 0;
  for (const key of keys) {
    let deleted = false;
    for (let attempt = 0; attempt < 3 && !deleted; attempt++) {
      deleted = await storage.deleteFile(key).catch(() => false);
    }
    if (!deleted) failed++;
  }
  return failed;
}

/**
 * BM-D3: the clearing step. Runs inside the caller's transaction with the account row already
 * locked; the caller checks `anonymizeBlockers` first and writes the audit row.
 */
export async function clearBuyerData(tx: LedgerTx, accountId: string): Promise<ClearedCounts> {
  const now = new Date();
  const account = await tx.account.findUniqueOrThrow({
    where: { id: accountId },
    select: { email: true },
  });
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
  await tx.campaignReminder.deleteMany({ where: { accountId } });
  const addresses = await tx.address.deleteMany({ where: { accountId } });
  await tx.cart.deleteMany({ where: { accountId } });
  await tx.savedItem.deleteMany({ where: { accountId } });
  // plan/54 REPORT N4: clear server-backed wishlist rows on account deletion/anonymization
  await tx.wishlistItem.deleteMany({ where: { accountId } });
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
  // plan/48 MS-P3: the message text stays for the seller; attachments, blocks and limits go.
  await tx.messagingBlock.deleteMany({ where: { buyerAccountId: accountId } });
  await tx.messagingRestriction.deleteMany({ where: { accountId } });
  const msgAtts = await tx.messageAttachment.deleteMany({
    where: { message: { senderAccountId: accountId } },
  });
  // plan/52 RC-T15: browsing history and the suggestions switch. Views, searches and rail events
  // go with their visitor rows (cascade); orders stay, so bought-together pairs keep their count.
  await tx.recoVisitor.deleteMany({ where: { accountId } });
  await tx.recoAccountPref.deleteMany({ where: { accountId } });
  // plan/53 SD5: the account leaves the shop it helped run; the invite kept its email address.
  await tx.sellerMember.updateMany({
    where: { accountId, removedAt: null },
    data: { removedAt: now, removedBy: accountId },
  });
  await tx.sellerMemberInvite.deleteMany({ where: { email: account.email } });
  // plan/55 FR-T15: card tries and the hashes of where the buyer was. The signs stay with the order.
  await tx.fraudCardAttempt.deleteMany({ where: { accountId } });
  await tx.fraudOrderCheck.updateMany({
    where: { accountId },
    data: { addressHash: null, networkHash: null },
  });
  return {
    addresses: addresses.count,
    orders,
    sessions: sessions.count,
    pointsExpired,
    messagingAttachments: msgAtts.count,
  };
}
