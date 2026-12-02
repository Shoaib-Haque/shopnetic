import { Prisma } from '@shopnetic/db';
import type { PaymentProviderName } from '../provider/provider.js';
import { runCapture } from './capture.js';
import { runRefund } from './refund.js';
import type { PaymentContext, PaymentOutcome } from './types.js';
import { runVoid } from './void.js';

export interface SettleResult {
  settled: number;
  stillPending: number;
}

const DEFAULT_BATCH = 50;
/** From here on every further attempt is logged as an error. It never gives up. */
const ALARM_ATTEMPTS = 10;

interface ClaimedOperation {
  id: string;
  sub_order_id: string;
  idempotency_key: string;
  attempts: number;
}

interface ClaimedVoid {
  id: string;
  sub_order_id: string;
  provider: PaymentProviderName;
  provider_ref: string;
  void_try_no: number;
  attempts: number;
}

/** The wait after attempt n; must match `backoffSeconds`. Counted on the old value, so n + 1. */
const NEXT_ATTEMPT = (attempts: Prisma.Sql): Prisma.Sql =>
  Prisma.sql`now() + make_interval(secs => (ARRAY[60, 120, 300, 900, 3600])[LEAST(${attempts} + 1, 5)])`;

/**
 * Takes ONE due row and moves its next attempt into the future in the same statement. Until then
 * no other sweeper takes it; the provider timeout is far shorter than the shortest wait.
 */
async function claimOperation(
  ctx: PaymentContext,
  table: 'capture' | 'refund',
): Promise<ClaimedOperation | undefined> {
  const name = Prisma.raw(`"payment"."${table}"`);
  const rows = await ctx.prisma.$queryRaw<ClaimedOperation[]>(Prisma.sql`
    UPDATE ${name} SET
      "attempts" = "attempts" + 1,
      "next_attempt_at" = ${NEXT_ATTEMPT(Prisma.sql`"attempts"`)},
      "updated_at" = now()
    WHERE "id" = (
      SELECT "id" FROM ${name}
      WHERE "status" = 'pending' AND "next_attempt_at" <= now()
      ORDER BY "next_attempt_at"
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id", "sub_order_id", "idempotency_key", "attempts"`);
  return rows[0];
}

async function claimVoid(ctx: PaymentContext): Promise<ClaimedVoid | undefined> {
  const rows = await ctx.prisma.$queryRaw<ClaimedVoid[]>(Prisma.sql`
    UPDATE "payment"."authorization" SET
      "void_attempts" = "void_attempts" + 1,
      "void_next_attempt_at" = ${NEXT_ATTEMPT(Prisma.sql`"void_attempts"`)},
      "updated_at" = now()
    WHERE "id" = (
      SELECT "id" FROM "payment"."authorization"
      WHERE "status" = 'void_pending' AND "void_next_attempt_at" <= now()
      ORDER BY "void_next_attempt_at"
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id", "sub_order_id", "provider", "provider_ref", "void_try_no", "void_attempts" AS "attempts"`);
  return rows[0];
}

/**
 * Finishes payment operations whose outcome was not known (crash, timeout, failed save), with the
 * same idempotency key. Safe to run in several processes and beside the API.
 */
export async function settlePending(
  ctx: PaymentContext,
  batch: number = DEFAULT_BATCH,
): Promise<SettleResult> {
  const result: SettleResult = { settled: 0, stillPending: 0 };

  async function drain(
    kind: string,
    next: () => Promise<
      { subOrderId: string; attempts: number; run: () => Promise<PaymentOutcome> } | undefined
    >,
  ): Promise<void> {
    for (let i = 0; i < batch; i++) {
      const claimed = await next();
      if (!claimed) return;
      const info = { kind, subOrderId: claimed.subOrderId, attempts: claimed.attempts };
      try {
        const outcome = await claimed.run();
        if (outcome.status !== 'pending') {
          result.settled++;
          continue;
        }
      } catch (err: unknown) {
        // One broken row must not stop the others.
        ctx.logger.error(
          { ...info, err: err instanceof Error ? err.message : String(err) },
          'payment settle failed',
        );
      }
      result.stillPending++;
      if (claimed.attempts >= ALARM_ATTEMPTS) {
        ctx.logger.error(info, 'payment operation still pending after many attempts');
      }
    }
  }

  await drain('capture', async () => {
    const row = await claimOperation(ctx, 'capture');
    if (!row) return undefined;
    const call = {
      captureId: row.id,
      subOrderId: row.sub_order_id,
      idempotencyKey: row.idempotency_key,
    };
    return {
      subOrderId: row.sub_order_id,
      attempts: row.attempts,
      run: () => runCapture(ctx, call),
    };
  });
  await drain('refund', async () => {
    const row = await claimOperation(ctx, 'refund');
    if (!row) return undefined;
    const call = {
      refundId: row.id,
      subOrderId: row.sub_order_id,
      idempotencyKey: row.idempotency_key,
    };
    return {
      subOrderId: row.sub_order_id,
      attempts: row.attempts,
      run: () => runRefund(ctx, call),
    };
  });
  await drain('void', async () => {
    const row = await claimVoid(ctx);
    if (!row) return undefined;
    const call = {
      authorizationId: row.id,
      subOrderId: row.sub_order_id,
      tryNo: row.void_try_no,
      providerRef: row.provider_ref,
      provider: row.provider,
    };
    return { subOrderId: row.sub_order_id, attempts: row.attempts, run: () => runVoid(ctx, call) };
  });
  return result;
}
