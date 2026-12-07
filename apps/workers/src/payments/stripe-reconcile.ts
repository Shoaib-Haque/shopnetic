import type { PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import {
  applyCaptureFeeBackfill,
  matchDisputeAdjustment,
  PAYOUT_BALANCE_TX_TYPES,
  postStripeTopup,
  reconcilePayoutDay,
  reconcileStripeDay,
  stripeRefUuid,
  StripePaymentProvider,
  upsertReconciliationIssue,
  type ReconBalanceTx,
  type ReconFeeToPost,
  type ReconIssueDraft,
} from '@shopnetic/payments';
import Stripe from 'stripe';
import { emitAdminBell, type AdminBellPublisher } from './admin-bell.js';

export { upsertReconciliationIssue, type ReconIssueDraft };

export const STRIPE_RECONCILE_QUEUE_NAME = 'stripe-reconcile';
export const STRIPE_RECONCILE_SCHEDULER_ID = 'stripe-reconcile-daily-0230-utc';
export const MAX_RECONCILE_DAYS_PER_RUN = 7;
export const RECONCILE_LOOKBACK_DAYS = 14;
const STALE_RUNNING_MS = 3_600_000;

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
  skipped?: boolean;
}

export function todayUtcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function previousUtcDay(now: Date = new Date()): string {
  return new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
}

export function addUtcDays(dayStr: string, deltaDays: number): string {
  const base = new Date(`${dayStr}T00:00:00.000Z`);
  return new Date(base.getTime() + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

function isStripeNotFound(err: unknown): boolean {
  return (
    err instanceof Stripe.errors.StripeInvalidRequestError &&
    (err.code === 'resource_missing' || err.statusCode === 404)
  );
}

function extractStripeErrorCode(err: unknown): string {
  if (err instanceof Stripe.errors.StripeError) {
    return (err.code ?? err.type ?? 'stripe_error').slice(0, 64);
  }
  if (err instanceof Error) {
    return (err.name || 'error').slice(0, 64);
  }
  return 'unknown';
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

async function claimReconciliationDay(
  prisma: PrismaClient,
  dayStart: Date,
  opts: { allowRerunOk: boolean; now: Date },
): Promise<boolean> {
  const staleCutoff = new Date(opts.now.getTime() - STALE_RUNNING_MS);
  const rows = await prisma.$queryRaw<Array<{ day: Date }>>`
    INSERT INTO "payment"."reconciliation_run" (
      "day",
      "started_at",
      "finished_at",
      "transactions_read",
      "matched",
      "issues_new",
      "fees_posted",
      "status",
      "error_code"
    )
    VALUES (
      ${dayStart}::date,
      ${opts.now},
      NULL,
      0,
      0,
      0,
      0,
      'running'::"payment"."ReconciliationRunStatus",
      NULL
    )
    ON CONFLICT ("day") DO UPDATE SET
      "started_at" = EXCLUDED."started_at",
      "finished_at" = NULL,
      "transactions_read" = 0,
      "matched" = 0,
      "issues_new" = 0,
      "fees_posted" = 0,
      "status" = 'running'::"payment"."ReconciliationRunStatus",
      "error_code" = NULL
    WHERE
      "payment"."reconciliation_run"."status" = 'failed'::"payment"."ReconciliationRunStatus"
      OR (
        "payment"."reconciliation_run"."status" = 'running'::"payment"."ReconciliationRunStatus"
        AND "payment"."reconciliation_run"."started_at" < ${staleCutoff}
      )
      OR (
        ${opts.allowRerunOk} = true
        AND "payment"."reconciliation_run"."status" = 'ok'::"payment"."ReconciliationRunStatus"
      )
    RETURNING "day"
  `;
  return rows.length > 0;
}

export async function runStripeReconcile(opts: {
  prisma: PrismaClient;
  stripeProvider: StripePaymentProvider;
  day?: string;
  now?: Date;
  allowRerunOk?: boolean;
  pubRedis?: AdminBellPublisher;
  logger?: StripeReconcileLogger;
}): Promise<StripeReconcileResult> {
  const now = opts.now ?? new Date();
  const dayStr = opts.day ?? previousUtcDay(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) {
    throw new Error(`Invalid reconciliation day "${dayStr}" (expected YYYY-MM-DD)`);
  }
  if (dayStr >= todayUtcDay(now)) {
    throw new Error(`Day ${dayStr} is not over yet (UTC); pick a past day.`);
  }

  const dayStart = new Date(`${dayStr}T00:00:00.000Z`);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const createdGte = Math.floor(dayStart.getTime() / 1000);
  const createdLt = Math.floor(dayEnd.getTime() / 1000);

  const allowRerunOk = opts.allowRerunOk ?? Boolean(opts.day);
  const claimed = await claimReconciliationDay(opts.prisma, dayStart, { allowRerunOk, now });
  if (!claimed) {
    opts.logger?.info({ day: dayStr }, 'stripe reconciliation day already claimed or completed');
    return {
      day: dayStr,
      transactionsRead: 0,
      matched: 0,
      issuesNew: 0,
      issuesExisting: 0,
      feesPosted: 0,
      skipped: true,
    };
  }

  try {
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
          status: true,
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
          select: { id: true, disputeRef: true, amountMinor: true, feeMinor: true, status: true },
        });
        if (cb) {
          matchedCount += 1;
          for (const issue of matchDisputeAdjustment({
            sourceId: cand.sourceId,
            txAmountMinor: cand.signedAmountMinor,
            txFeeMinor: cand.feeMinor,
            chargeback: { ...cb, currency: 'USD' },
          })) {
            finalIssues.push(issue);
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

    // plan/45 PO-T23: payout transfers, their reversals, and top-ups.
    const payoutTxs = txs.filter((t) => PAYOUT_BALANCE_TX_TYPES.has(t.type) && t.sourceId);
    const transferRefs = payoutTxs
      .filter((t) => t.type === 'transfer')
      .map((t) => t.sourceId)
      .filter((r): r is string => r !== null);
    const reversalRefIds = payoutTxs
      .filter((t) => t.type === 'transfer_refund')
      .map((t) => stripeRefUuid(t.sourceId ?? ''));
    const [payoutRows, sentJournals, reversalJournals] = await Promise.all([
      transferRefs.length > 0
        ? opts.prisma.sellerPayout.findMany({
            where: { stripeTransferRef: { in: transferRefs } },
            select: { id: true, stripeTransferRef: true, amountMinor: true },
          })
        : Promise.resolve([]),
      opts.prisma.ledgerJournal.findMany({
        where: { type: 'payout_transfer', createdAt: { gte: dayStart, lt: dayEnd } },
        select: { refId: true },
      }),
      reversalRefIds.length > 0
        ? opts.prisma.ledgerJournal.findMany({
            where: { type: 'payout_transfer_reversal', refId: { in: reversalRefIds } },
            select: { refId: true },
          })
        : Promise.resolve([]),
    ]);
    const sentRows =
      sentJournals.length > 0
        ? await opts.prisma.sellerPayout.findMany({
            where: {
              id: { in: sentJournals.map((j) => j.refId) },
              stripeTransferRef: { not: null },
            },
            select: { id: true, stripeTransferRef: true, amountMinor: true },
          })
        : [];
    const toRecon = (r: { id: string; stripeTransferRef: string | null; amountMinor: bigint }) => ({
      id: r.id,
      transferRef: r.stripeTransferRef ?? '',
      amountMinor: r.amountMinor,
    });
    const payoutMatch = reconcilePayoutDay({
      txs: payoutTxs,
      payoutsByTransferRef: new Map(payoutRows.map((r) => [r.stripeTransferRef ?? '', toRecon(r)])),
      sentThatDay: sentRows.map(toRecon),
      postedReversalRefIds: new Set(reversalJournals.map((j) => j.refId)),
    });
    matchedCount += payoutMatch.matchedCount;
    for (const issue of payoutMatch.issues) {
      // Midnight edge: a transfer we sent late on day D may sit on Stripe's day D+1.
      if (issue.kind === 'missing_at_stripe' && issue.providerRef.startsWith('tr_')) {
        try {
          const tr = await opts.stripeProvider.retrieveTransfer(issue.providerRef);
          matchedCount += 1;
          if (issue.expectedMinor !== null && BigInt(tr.amount) !== issue.expectedMinor) {
            finalIssues.push({ ...issue, kind: 'amount_mismatch', actualMinor: BigInt(tr.amount) });
          }
          continue;
        } catch (err: unknown) {
          if (!isStripeNotFound(err)) {
            opts.logger?.error(
              { day: dayStr, ref: issue.providerRef, ...stripeErrorLogMeta(err) },
              'stripe reconciliation failed retrieving transfer fallback',
            );
            throw err;
          }
        }
      }
      finalIssues.push(issue);
    }

    let issuesNew = 0;
    let issuesExisting = 0;
    let feesPosted = 0;
    let topupsPosted = 0;

    await opts.prisma.$transaction(
      async (tx) => {
        for (const topup of payoutMatch.topups) {
          if (await postStripeTopup(tx, topup.ref, topup.amountMinor)) topupsPosted += 1;
        }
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
      },
      { timeout: 30_000, maxWait: 5_000 },
    );

    await opts.prisma.reconciliationRun.update({
      where: { day: dayStart },
      data: {
        finishedAt: new Date(),
        transactionsRead: txs.length,
        matched: matchedCount,
        issuesNew,
        feesPosted,
        status: 'ok',
        errorCode: null,
      },
    });

    opts.logger?.info(
      {
        day: dayStr,
        transactionsRead: txs.length,
        matched: matchedCount,
        issuesNew,
        issuesExisting,
        feesPosted,
        topupsPosted,
      },
      'stripe reconciliation completed',
    );

    if (issuesNew > 0) {
      await emitAdminBell(opts.pubRedis, {
        kind: DomainEvent.PAYMENT_RECONCILIATION_ALERT,
        title: `Reconciliation: ${issuesNew} new ${issuesNew === 1 ? 'issue' : 'issues'} for ${dayStr}`,
        targetType: 'order',
        link: '/payments/reconciliation',
      });
    }

    return {
      day: dayStr,
      transactionsRead: txs.length,
      matched: matchedCount,
      issuesNew,
      issuesExisting,
      feesPosted,
    };
  } catch (err: unknown) {
    await opts.prisma.reconciliationRun
      .update({
        where: { day: dayStart },
        data: {
          finishedAt: new Date(),
          status: 'failed',
          errorCode: extractStripeErrorCode(err),
        },
      })
      .catch(() => {});
    throw err;
  }
}

/**
 * Missed-run catch-up (plan/44 S5-fix2 M2, S5-fix3 L1/L2):
 * Looks back over a fixed 14-day window ending yesterday (UTC). Reconciles every day
 * without an `ok` row (never before the first `ok` row ever written), plus any `failed`
 * or stale (> 1 h) `running` rows in that window, oldest first, capped at 7 days per run.
 * If no `ok` row exists yet, reconciles only yesterday.
 * Logs each failed day and throws after the loop if any day failed so BullMQ retries.
 */
export async function runStripeReconcileCatchup(opts: {
  prisma: PrismaClient;
  stripeProvider: StripePaymentProvider;
  now?: Date;
  pubRedis?: AdminBellPublisher;
  logger?: StripeReconcileLogger;
}): Promise<StripeReconcileResult[]> {
  const now = opts.now ?? new Date();
  const yesterdayStr = previousUtcDay(now);
  const yesterdayDate = new Date(`${yesterdayStr}T00:00:00.000Z`);
  const windowStartStr = addUtcDays(yesterdayStr, -(RECONCILE_LOOKBACK_DAYS - 1));
  const windowStartDate = new Date(`${windowStartStr}T00:00:00.000Z`);
  const staleCutoff = new Date(now.getTime() - STALE_RUNNING_MS);

  const [firstOk, okInWindow, retryRows] = await Promise.all([
    opts.prisma.reconciliationRun.findFirst({
      where: { status: 'ok' },
      orderBy: { day: 'asc' },
      select: { day: true },
    }),
    opts.prisma.reconciliationRun.findMany({
      where: {
        status: 'ok',
        day: { gte: windowStartDate, lte: yesterdayDate },
      },
      select: { day: true },
    }),
    opts.prisma.reconciliationRun.findMany({
      where: {
        day: { gte: windowStartDate, lte: yesterdayDate },
        OR: [{ status: 'failed' }, { status: 'running', startedAt: { lt: staleCutoff } }],
      },
      orderBy: { day: 'asc' },
      select: { day: true },
    }),
  ]);

  const daySet = new Set<string>(retryRows.map((r) => r.day.toISOString().slice(0, 10)));
  if (firstOk) {
    const firstOkStr = firstOk.day.toISOString().slice(0, 10);
    const okSet = new Set<string>(okInWindow.map((r) => r.day.toISOString().slice(0, 10)));
    const effectiveStartStr = firstOkStr > windowStartStr ? firstOkStr : windowStartStr;
    let cursor = effectiveStartStr;
    while (cursor <= yesterdayStr) {
      if (!okSet.has(cursor)) {
        daySet.add(cursor);
      }
      cursor = addUtcDays(cursor, 1);
    }
  } else {
    daySet.add(yesterdayStr);
  }

  const allDays = Array.from(daySet).sort();
  if (allDays.length > MAX_RECONCILE_DAYS_PER_RUN) {
    opts.logger?.warn(
      { missingDays: allDays.length, cap: MAX_RECONCILE_DAYS_PER_RUN },
      'stripe reconciliation backlog exceeds per-run cap; running oldest 7 days',
    );
  }

  const daysToRun = allDays.slice(0, MAX_RECONCILE_DAYS_PER_RUN);
  const results: StripeReconcileResult[] = [];
  const failedDays: string[] = [];
  for (const day of daysToRun) {
    try {
      const res = await runStripeReconcile({
        prisma: opts.prisma,
        stripeProvider: opts.stripeProvider,
        day,
        now,
        allowRerunOk: false,
        ...(opts.pubRedis ? { pubRedis: opts.pubRedis } : {}),
        ...(opts.logger ? { logger: opts.logger } : {}),
      });
      results.push(res);
    } catch (err: unknown) {
      failedDays.push(day);
      opts.logger?.error(
        { day, ...stripeErrorLogMeta(err) },
        'stripe reconciliation failed for day',
      );
    }
  }
  if (failedDays.length > 0) {
    throw new Error(
      `stripe reconciliation failed for ${failedDays.length} day(s): ${failedDays.join(', ')}`,
    );
  }
  return results;
}
