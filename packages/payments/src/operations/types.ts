import type { ActorType, PrismaClient } from '@shopnetic/db';
import type { LedgerTx } from '../ledger/ledger.js';
import type { PaymentProvider, PaymentProviderRegistry } from '../provider/provider.js';

/** Who asked. The sweeper finishes as `system`. */
export interface PaymentActor {
  type: ActorType;
  accountId: string | null;
}

/**
 * Runs in the transaction that starts a new refund try, under its locks: the audit row of a staff
 * retry is written there, so it exists exactly when the retry does.
 */
export type OnRefundTry = (tx: LedgerTx) => Promise<void>;

export const SYSTEM_ACTOR: PaymentActor = { type: 'system', accountId: null };

/**
 * `pending`: the outcome is not known yet; the settle sweeper goes on with the same key.
 * `failed`: refused for good, no money moved, nothing in the ledger. `final`: a capture that cannot
 * be tried again (limit reached or the hold has run out).
 */
export type PaymentOutcome =
  | { status: 'succeeded' }
  | { status: 'pending' }
  | { status: 'failed'; code: string; final?: boolean };

export type PaymentErrorCode =
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PAYMENT_PENDING'
  | 'INVALID_STATE'
  /** plan/55 FR-T7: the order waits for the payment check. */
  | 'ORDER_ON_HOLD'
  | 'CAPTURE_LIMIT'
  | 'AMOUNT_MISMATCH'
  | 'NOT_ASSIGNED'
  | 'CODE_INVALID'
  | 'OWN_CASH'
  | 'CASH_CHANGED'
  /** plan/47 RT-T8: the refunds of a parcel would be more than was captured. */
  | 'REFUND_EXCEEDS_CAPTURED'
  // plan/50 SH4a: carrier labels, one code per failure mode.
  /** `CARRIER_PROVIDER=none` (SH-T32). */
  | 'CARRIER_NOT_AVAILABLE'
  /** A carrier box is packed by buying its label, not by "Packed". */
  | 'LABEL_NEEDED'
  /** A label of this box is waiting for the card or being bought. */
  | 'LABEL_PENDING'
  /** The carrier did not find the buyer's address. */
  | 'LABEL_ADDRESS_INVALID'
  /** The warehouse address cannot be a US sender address. */
  | 'LABEL_SENDER_INVALID'
  /** No carrier offered a rate. */
  | 'LABEL_NO_RATE'
  /** Above `label_max_minor` (SH-T43). */
  | 'LABEL_TOO_EXPENSIVE'
  /** A carrier return whose boxes have no bought label to take the size from (SH-T75). */
  | 'LABEL_NO_SIZE'
  /** The carrier service did not answer. */
  | 'LABEL_PROVIDER_DOWN'
  /** The box has left; its label can no longer be voided (SH-T49). */
  | 'LABEL_ALREADY_SCANNED'
  /** From the first capture on the buyer can no longer cancel (SH-T45). */
  | 'PAID_NO_CANCEL'
  /** A carrier bill above what is owed to the carrier (SH-T51). */
  | 'BILL_ABOVE_OWED';

/** The operation is not possible now; nothing was written and the provider was not called. */
export class PaymentError extends Error {
  constructor(
    readonly code: PaymentErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PaymentError';
  }
}

export interface PaymentLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface PaymentContext {
  prisma: PrismaClient;
  provider: PaymentProvider;
  providers?: PaymentProviderRegistry;
  logger: PaymentLogger;
  /** Only tests change it. Must stay well below the first retry (60 s). */
  timeoutMs?: number;
}

/** Owner decision 2026-11-25: at most 3 capture tries per parcel. */
export const CAPTURE_MAX_TRIES = 3;
export const PROVIDER_TIMEOUT_MS = 10_000;
