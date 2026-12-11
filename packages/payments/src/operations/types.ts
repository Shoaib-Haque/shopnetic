import type { ActorType, PrismaClient } from '@shopnetic/db';
import type { PaymentProvider, PaymentProviderRegistry } from '../provider/provider.js';

/** Who asked. The sweeper finishes as `system`. */
export interface PaymentActor {
  type: ActorType;
  accountId: string | null;
}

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
  | 'PAYMENT_PENDING'
  | 'INVALID_STATE'
  | 'CAPTURE_LIMIT'
  | 'AMOUNT_MISMATCH'
  | 'NOT_ASSIGNED'
  | 'CODE_INVALID'
  | 'OWN_CASH'
  | 'CASH_CHANGED'
  /** plan/47 RT-T8: the refunds of a parcel would be more than was captured. */
  | 'REFUND_EXCEEDS_CAPTURED';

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
