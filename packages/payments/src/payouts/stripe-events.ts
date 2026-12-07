import { Prisma } from '@shopnetic/db';
import { payoutTransferReversalJournal, stripeTopupJournal } from '../ledger/journals.js';
import { postJournal, type LedgerTx } from '../ledger/ledger.js';
import { lockSellerPayouts, stripeRefUuid } from './state.js';

export interface TransferReversalInput {
  transferRef: string;
  /** The transfer's own amount and Stripe's `amount_reversed` (both minor units). */
  transferAmountMinor: bigint;
  amountReversedMinor: bigint;
  reversals: Array<{ id: string; amountMinor: bigint }>;
}

export interface TransferReversalResult {
  /** `null` when the transfer is not one of our payouts (e.g. the P0 probe). */
  payoutId: string | null;
  journalsPosted: number;
  fullyReversed: boolean;
}

/**
 * `transfer.reversed` (plan/45 PO-T6, PO-T22): one reversal journal per Stripe reversal id
 * (money back to the seller's available), and the row becomes `reversed` once the whole
 * transfer is reversed. Posting the same reversal again writes nothing.
 */
export async function applyTransferReversals(
  tx: LedgerTx,
  input: TransferReversalInput,
  now: Date,
): Promise<TransferReversalResult> {
  const row = await tx.sellerPayout.findUnique({
    where: { stripeTransferRef: input.transferRef },
    select: { id: true, sellerId: true, amountMinor: true, status: true },
  });
  if (!row) return { payoutId: null, journalsPosted: 0, fullyReversed: false };

  await lockSellerPayouts(tx, row.sellerId);
  let journalsPosted = 0;
  for (const r of input.reversals) {
    if (r.amountMinor <= 0n) continue;
    const posted = await postJournal(tx, {
      ...payoutTransferReversalJournal(stripeRefUuid(r.id), row.sellerId, r.amountMinor),
      description: `Stripe transfer reversal ${r.id}`.slice(0, 200),
    });
    if (posted.created) journalsPosted += 1;
  }
  const fullyReversed = input.amountReversedMinor >= row.amountMinor;
  if (fullyReversed && row.status !== 'reversed') {
    await tx.sellerPayout.update({
      where: { id: row.id },
      data: { status: 'reversed', updatedAt: now },
    });
  }
  return { payoutId: row.id, journalsPosted, fullyReversed };
}

/**
 * `account.external_account.created|updated` on a connected account (PO-T21): payouts wait
 * 72 h. Raw SQL so the admin edit guard (`updated_at`) does not move. Returns the seller id.
 */
export async function markBankChanged(
  tx: LedgerTx,
  stripeAccountRef: string,
  now: Date,
): Promise<string | null> {
  const seller = await tx.seller.findUnique({
    where: { stripeAccountRef },
    select: { id: true },
  });
  if (!seller) return null;
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "payment"."seller_payout_setting" ("seller_id", "bank_changed_at")
    VALUES (${seller.id}::uuid, ${now})
    ON CONFLICT ("seller_id") DO UPDATE SET "bank_changed_at" = EXCLUDED."bank_changed_at"`);
  return seller.id;
}

/** A Stripe top-up seen by reconciliation (PO-T8): one journal per top-up id. */
export async function postStripeTopup(
  tx: LedgerTx,
  topupRef: string,
  amountMinor: bigint,
): Promise<boolean> {
  if (amountMinor <= 0n) return false;
  const posted = await postJournal(tx, {
    ...stripeTopupJournal(stripeRefUuid(topupRef), amountMinor),
    description: `Stripe top-up ${topupRef}`.slice(0, 200),
  });
  return posted.created;
}
