import { DomainEvent } from '@shopnetic/events';
import { commissionJournal, saleJournal } from '../ledger/journals.js';
import type { LedgerTx } from '../ledger/ledger.js';
import { releaseDigitalPart } from '../digital/release.js';
import { postAll, recordResult, type LockedParcel } from './common.js';
import { assertPartNotHeld } from './order-hold.js';
import type { PaymentActor } from './types.js';

/**
 * What a seller part still has to pay before a box may leave (plan/50 SH-T38), the one rule for the
 * driver's pickup and for a carrier label:
 * - `nothing`: a replacement parcel (never paid, plan/47 RT5) or a part that was charged already;
 * - `wallet_only`: paid wholly with the wallet: the capture of 0 marks the paid moment;
 * - `card`: the card hold is captured;
 * - `cod`: cash on delivery, paid at the door.
 */
export type PartPayment = 'nothing' | 'wallet_only' | 'card' | 'cod';

export function partPaymentOf(
  locked: Pick<LockedParcel, 'isReplacement' | 'isCard' | 'walletPaidMinor'> & {
    amounts: Pick<LockedParcel['amounts'], 'totalMinor'>;
  },
  captureStatus: string | null | undefined,
): PartPayment {
  if (locked.isReplacement || captureStatus === 'succeeded') return 'nothing';
  if (!locked.isCard) return 'cod';
  const walletOnly =
    locked.walletPaidMinor > 0n && locked.walletPaidMinor === locked.amounts.totalMinor;
  return walletOnly ? 'wallet_only' : 'card';
}

/** A part counts as charged from its first succeeded capture on (also the wallet one of 0). */
export async function isPartCaptured(tx: LedgerTx, subOrderId: string): Promise<boolean> {
  const capture = await tx.paymentCapture.findUnique({
    where: { subOrderId },
    select: { status: true },
  });
  return capture?.status === 'succeeded';
}

/**
 * The paid moment of a part paid wholly with the wallet (plan/47 RT4), in the caller's
 * transaction under the lock. A capture of 0 on the card, so invoices, tax records and reports see
 * it like any card parcel. No authorization: nothing here ever calls Stripe. It does not move a box.
 * `parcelId` is null for a digital part, which has no box and is released here (plan/51 DG-T11).
 */
export async function payWalletOnly(
  tx: LedgerTx,
  locked: LockedParcel,
  parcelId: string | null,
  actor: PaymentActor,
): Promise<void> {
  assertPartNotHeld(locked);
  const { subOrderId } = locked.parcel;
  await tx.paymentCapture.create({
    data: {
      subOrderId,
      parcelId,
      amountMinor: 0n,
      status: 'succeeded',
      succeededAt: new Date(),
      idempotencyKey: `wallet-capture:${subOrderId}`,
    },
  });
  await postAll(tx, [
    saleJournal(locked.parcel, locked.amounts, locked.walletPaidMinor),
    commissionJournal(locked.parcel, locked.amounts, locked.commissionMinor),
  ]);
  await recordResult(tx, locked, actor, {
    name: DomainEvent.PAYMENT_CAPTURED,
    type: 'payment_captured',
    amountMinor: 0n,
    walletMinor: locked.walletPaidMinor,
  });
  await releaseDigitalPart(tx, subOrderId);
}
