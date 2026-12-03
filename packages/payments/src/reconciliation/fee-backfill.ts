import { cardFeeJournal } from '../ledger/journals.js';
import { postJournal, type LedgerTx } from '../ledger/ledger.js';

/**
 * Idempotent fee backfill shared between S3 webhook `charge.updated` /
 * `charge.captured` and S5 nightly `stripe-reconcile`.
 *
 * Sets `payment.capture.fee_minor` when null and posts `cardFeeJournal` once.
 * Returns `true` if a new `card_fee` journal was created.
 */
export async function applyCaptureFeeBackfill(
  tx: LedgerTx,
  captureId: string,
  feeMinor: bigint,
): Promise<boolean> {
  await tx.paymentCapture.updateMany({
    where: { id: captureId, feeMinor: null },
    data: { feeMinor },
  });

  if (feeMinor <= 0n) {
    return false;
  }

  const existingJournal = await tx.ledgerJournal.findUnique({
    where: {
      type_refType_refId: {
        type: 'card_fee',
        refType: 'capture',
        refId: captureId,
      },
    },
    select: { id: true },
  });

  if (existingJournal) {
    return false;
  }

  const posted = await postJournal(tx, cardFeeJournal(captureId, feeMinor));
  return posted.created;
}
