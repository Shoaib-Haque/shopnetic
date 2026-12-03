import type { PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import {
  applyCaptureFeeBackfill,
  reconcileStripeDay,
  StripePaymentProvider,
  type ReconBalanceTx,
  type ReconFeeToPost,
} from '@shopnetic/payments';
import type { Redis } from 'ioredis';
import Stripe from 'stripe';

export const STRIPE_RECONCILE_QUEUE_NAME = 'stripe-reconcile';
export const STRIPE_RECONCILE_SCHEDULER_ID = 'stripe-reconcile-daily-0230-utc';
export const ADMIN_NOTIFICATIONS_CHANNEL = 'realtime:admin';

export interface StripeReconcileLogger {
  info(obj: Record<string, unknown> | string, msg?: string): void;
  warn(obj: Record<string, unknown> | string, msg?: string): void;
  error(obj: Record<string, unknown> | string, msg?: string): void;
}

export interface StripeReconcileResult {
  day: string;
  transactionsRead: number;
  matched: number;
  issuesNew: number;
  issuesExisting: number;
  feesPosted: number;
}

export interface ReconIssueDraft {
  kind:
    | 'missing_at_stripe'
    | 'missing_here'
    | 'amount_mismatch'
    | 'fee_mismatch'
    | 'refund_failed'
    | 'partial_dispute'
    | 'other';
  providerRef: string | null;
  ourRef: string | null;
  expectedMinor: bigint | null;
  actualMinor: bigint | null;
  currency: string;
}

export function previousUtcDay(now: Date = new Date()): string {
  return new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
}

function isStripeNotFound(err: unknown): boolean {
  return (
    err instanceof Stripe.errors.StripeInvalidRequestError &&
    (err.code === 'resource_missing' || err.statusCode === 404)
  );
}

function stripeErrorLogMeta(err: unknown): Record<string, unknown> {
  if (err instanceof Stripe.errors.StripeError) {
    return {
      stripeErrorType: err.type,
      ...(err.code ? { stripeErrorCode: err.code } : {}),
      ...(err.statusCode !== undefined ? { statusCode: err.statusCode } : {}),
    };
  }
  return { errorName: err instanceof Error ? err.name : 'unknown' };
}

export async function upsertReconciliationIssue(
  tx: Pick<PrismaClient, '$queryRaw'>,
  issue: ReconIssueDraft,
  dayDate: Date,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO "payment"."reconciliation_issue" (
      "kind",
      "provider_ref",
      "our_ref",
      "expected_minor",
      "actual_minor",
      "currency",
      "day"
    )
    VALUES (
      ${issue.kind}::"payment"."ReconciliationIssueKind",
      ${issue.providerRef},
      ${issue.ourRef}::uuid,
      ${issue.expectedMinor},
      ${issue.actualMinor},
      ${issue.currency},
      ${dayDate}::date
    )
    ON CONFLICT ("kind", "provider_ref", "our_ref") DO NOTHING
    RETURNING "id"
  `;
  return rows.length > 0;
}

export async function runStripeReconcile(opts: {
  prisma: PrismaClient;
  stripeProvider: StripePaymentProvider;
  day?: string;
  now?: Date;
  pubRedis?: Pick<Redis, 'publish'>;
  logger?: StripeReconcileLogger;
}): Promise<StripeReconcileResult> {
  const dayStr = opts.day ?? previousUtcDay(opts.now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) {
    throw new Error(`Invalid reconciliation day "${dayStr}" (expected YYYY-MM-DD)`);
  }

  const dayStart = new Date(`${dayStr}T00:00:00.000Z`);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const createdGte = Math.floor(dayStart.getTime() / 1000);
  const createdLt = Math.floor(dayEnd.getTime() / 1000);

  let rawTxs: Stripe.BalanceTransaction[];
  try {
    rawTxs = await opts.stripeProvider.listBalanceTransactions(createdGte, createdLt);
  } catch (err: unknown) {
    opts.logger?.error(
      { day: dayStr, ...stripeErrorLogMeta(err) },
      'stripe reconciliation failed listing balance transactions',
    );
    throw err;
  }

  const txs: ReconBalanceTx[] = rawTxs.map((bt) => ({
    id: bt.id,
    type: bt.type,
    sourceId: typeof bt.source === 'string' ? bt.source : (bt.source?.id ?? null),
    amountMinor: BigInt(bt.amount),
    feeMinor: BigInt(bt.fee),
    currency: bt.currency.toUpperCase(),
    created: bt.created,
  }));

  const [captures, refunds, chargebacks] = await Promise.all([
    opts.prisma.paymentCapture.findMany({
      where: {
        status: 'succeeded',
        succeededAt: { gte: dayStart, lt: dayEnd },
        authorization: { provider: 'stripe' },
      },
      select: {
        id: true,
        chargeRef: true,
        providerRef: true,
        amountMinor: true,
        feeMinor: true,
        currency: true,
      },
    }),
    opts.prisma.paymentRefund.findMany({
      where: {
        status: 'succeeded',
        succeededAt: { gte: dayStart, lt: dayEnd },
        authorization: { provider: 'stripe' },
      },
      select: {
        id: true,
        providerRef: true,
        amountMinor: true,
        currency: true,
      },
    }),
    opts.prisma.chargeback.findMany({
      where: {
        openedAt: { gte: dayStart, lt: dayEnd },
      },
      select: {
        id: true,
        disputeRef: true,
        amountMinor: true,
        feeMinor: true,
      },
    }),
  ]);

  const matched = reconcileStripeDay({
    txs,
    captures,
    refunds,
    chargebacks: chargebacks.map((cb) => ({ ...cb, currency: 'USD' })),
  });
  let matchedCount = matched.matchedCount;
  const feesToPost: ReconFeeToPost[] = [...matched.feesToPost];
  const finalIssues: ReconIssueDraft[] = matched.issues.map((i) => ({
    kind: i.kind,
    providerRef: i.providerRef,
    ourRef: i.ourRef,
    expectedMinor: i.expectedMinor,
    actualMinor: i.actualMinor,
    currency: i.currency,
  }));

  // Midnight fallback (1): Stripe balance tx has no local row on day D -> check DB without day filter.
  for (const cand of matched.candidateMissingHere) {
    if (cand.txType === 'charge' || cand.txType === 'payment') {
      const cap = await opts.prisma.paymentCapture.findFirst({
        where: {
          chargeRef: cand.sourceId,
          status: 'succeeded',
          authorization: { provider: 'stripe' },
        },
        select: { id: true, amountMinor: true, feeMinor: true, currency: true },
      });
      if (cap) {
        matchedCount += 1;
        if (cand.amountMinor !== cap.amountMinor) {
          finalIssues.push({
            kind: 'amount_mismatch',
            providerRef: cand.sourceId,
            ourRef: cap.id,
            expectedMinor: cap.amountMinor,
            actualMinor: cand.amountMinor,
            currency: cap.currency.toUpperCase(),
          });
        }
        if (cap.feeMinor === null) {
          feesToPost.push({
            captureId: cap.id,
            chargeRef: cand.sourceId,
            feeMinor: cand.feeMinor,
          });
        } else if (cand.feeMinor !== cap.feeMinor) {
          finalIssues.push({
            kind: 'fee_mismatch',
            providerRef: cand.sourceId,
            ourRef: cap.id,
            expectedMinor: cap.feeMinor,
            actualMinor: cand.feeMinor,
            currency: cap.currency.toUpperCase(),
          });
        }
        continue;
      }
    } else if (cand.txType === 'refund' || cand.txType === 'payment_refund') {
      const ref = await opts.prisma.paymentRefund.findFirst({
        where: {
          providerRef: cand.sourceId,
          status: 'succeeded',
          authorization: { provider: 'stripe' },
        },
        select: { id: true, amountMinor: true, currency: true },
      });
      if (ref) {
        matchedCount += 1;
        if (cand.amountMinor !== ref.amountMinor) {
          finalIssues.push({
            kind: 'amount_mismatch',
            providerRef: cand.sourceId,
            ourRef: ref.id,
            expectedMinor: ref.amountMinor,
            actualMinor: cand.amountMinor,
            currency: ref.currency.toUpperCase(),
          });
        }
        continue;
      }
    } else if (cand.txType === 'adjustment') {
      const cb = await opts.prisma.chargeback.findFirst({
        where: { disputeRef: cand.sourceId },
        select: { id: true, amountMinor: true, feeMinor: true },
      });
      if (cb) {
        matchedCount += 1;
        if (cand.amountMinor !== cb.amountMinor) {
          finalIssues.push({
            kind: 'amount_mismatch',
            providerRef: cand.sourceId,
            ourRef: cb.id,
            expectedMinor: cb.amountMinor,
            actualMinor: cand.amountMinor,
            currency: 'USD',
          });
        }
        if (cand.feeMinor !== cb.feeMinor) {
          finalIssues.push({
            kind: 'fee_mismatch',
            providerRef: cand.sourceId,
            ourRef: cb.id,
            expectedMinor: cb.feeMinor,
            actualMinor: cand.feeMinor,
            currency: 'USD',
          });
        }
        continue;
      }
    }

    finalIssues.push({
      kind: 'missing_here',
      providerRef: cand.sourceId,
      ourRef: null,
      expectedMinor: null,
      actualMinor: cand.amountMinor,
      currency: cand.currency,
    });
  }

  // Midnight fallback (2): our succeeded row has no balance tx on day D -> retrieve single object from Stripe.
  for (const cand of matched.candidateMissingAtStripe) {
    if (cand.entityKind === 'capture' && cand.providerRef.startsWith('ch_')) {
      try {
        const ch = await opts.stripeProvider.retrieveCharge(cand.providerRef);
        if (ch.paid) {
          matchedCount += 1;
          const actualAmount = BigInt(ch.amount);
          if (actualAmount !== cand.expectedMinor) {
            finalIssues.push({
              kind: 'amount_mismatch',
              providerRef: cand.providerRef,
              ourRef: cand.ourRef,
              expectedMinor: cand.expectedMinor,
              actualMinor: actualAmount,
              currency: cand.currency,
            });
          }
          const bt =
            typeof ch.balance_transaction === 'object' && ch.balance_transaction !== null
              ? ch.balance_transaction
              : null;
          if (bt && typeof bt.fee === 'number') {
            const cap = captures.find((c) => c.id === cand.ourRef);
            const feeMinor = BigInt(bt.fee);
            if (cap?.feeMinor === null) {
              feesToPost.push({
                captureId: cand.ourRef,
                chargeRef: cand.providerRef,
                feeMinor,
              });
            } else if (cap && cap.feeMinor !== feeMinor) {
              finalIssues.push({
                kind: 'fee_mismatch',
                providerRef: cand.providerRef,
                ourRef: cand.ourRef,
                expectedMinor: cap.feeMinor,
                actualMinor: feeMinor,
                currency: cand.currency,
              });
            }
          }
          continue;
        }
      } catch (err: unknown) {
        if (!isStripeNotFound(err)) {
          opts.logger?.error(
            { day: dayStr, ref: cand.providerRef, ...stripeErrorLogMeta(err) },
            'stripe reconciliation failed retrieving capture fallback',
          );
          throw err;
        }
      }
    } else if (cand.entityKind === 'refund' && cand.providerRef.startsWith('re_')) {
      try {
        const ref = await opts.stripeProvider.retrieveRefund(cand.providerRef);
        if (ref.status === 'succeeded') {
          matchedCount += 1;
          const actualAmount = BigInt(ref.amount);
          if (actualAmount !== cand.expectedMinor) {
            finalIssues.push({
              kind: 'amount_mismatch',
              providerRef: cand.providerRef,
              ourRef: cand.ourRef,
              expectedMinor: cand.expectedMinor,
              actualMinor: actualAmount,
              currency: cand.currency,
            });
          }
          continue;
        }
        if (ref.status === 'failed') {
          finalIssues.push({
            kind: 'refund_failed',
            providerRef: cand.providerRef,
            ourRef: cand.ourRef,
            expectedMinor: cand.expectedMinor,
            actualMinor: null,
            currency: cand.currency,
          });
          continue;
        }
      } catch (err: unknown) {
        if (!isStripeNotFound(err)) {
          opts.logger?.error(
            { day: dayStr, ref: cand.providerRef, ...stripeErrorLogMeta(err) },
            'stripe reconciliation failed retrieving refund fallback',
          );
          throw err;
        }
      }
    } else if (cand.entityKind === 'chargeback' && cand.providerRef.startsWith('du_')) {
      try {
        const dispute = await opts.stripeProvider.retrieveDispute(cand.providerRef);
        matchedCount += 1;
        const actualAmount = BigInt(dispute.amount);
        if (actualAmount !== cand.expectedMinor) {
          finalIssues.push({
            kind: 'amount_mismatch',
            providerRef: cand.providerRef,
            ourRef: cand.ourRef,
            expectedMinor: cand.expectedMinor,
            actualMinor: actualAmount,
            currency: cand.currency,
          });
        }
        continue;
      } catch (err: unknown) {
        if (!isStripeNotFound(err)) {
          opts.logger?.error(
            { day: dayStr, ref: cand.providerRef, ...stripeErrorLogMeta(err) },
            'stripe reconciliation failed retrieving dispute fallback',
          );
          throw err;
        }
      }
    }

    finalIssues.push({
      kind: 'missing_at_stripe',
      providerRef: cand.providerRef || null,
      ourRef: cand.ourRef,
      expectedMinor: cand.expectedMinor,
      actualMinor: null,
      currency: cand.currency,
    });
  }

  let issuesNew = 0;
  let issuesExisting = 0;
  let feesPosted = 0;

  await opts.prisma.$transaction(async (tx) => {
    for (const fee of feesToPost) {
      if (await applyCaptureFeeBackfill(tx, fee.captureId, fee.feeMinor)) {
        feesPosted += 1;
      }
    }

    for (const issue of finalIssues) {
      const inserted = await upsertReconciliationIssue(tx, issue, dayStart);
      if (inserted) {
        issuesNew += 1;
      } else {
        issuesExisting += 1;
      }
    }
  });

  opts.logger?.info(
    {
      day: dayStr,
      transactionsRead: txs.length,
      matched: matchedCount,
      issuesNew,
      issuesExisting,
      feesPosted,
    },
    'stripe reconciliation completed',
  );

  if (issuesNew > 0 && opts.pubRedis) {
    const payload = JSON.stringify({
      event: 'system.alert',
      queue: 'disputes',
      data: {
        kind: DomainEvent.PAYMENT_RECONCILIATION_ALERT,
        title: `Reconciliation: ${issuesNew} new ${issuesNew === 1 ? 'issue' : 'issues'} for ${dayStr}`,
        targetType: 'order',
        link: '/payments/reconciliation',
      },
    });
    await opts.pubRedis.publish(ADMIN_NOTIFICATIONS_CHANNEL, payload);
  }

  return {
    day: dayStr,
    transactionsRead: txs.length,
    matched: matchedCount,
    issuesNew,
    issuesExisting,
    feesPosted,
  };
}
