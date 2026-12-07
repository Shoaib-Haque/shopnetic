import type { PrismaClient } from '@shopnetic/db';
import { formatMoney } from '@shopnetic/contracts';
import { DomainEvent, QueueName, type NotificationDispatchJob } from '@shopnetic/events';
import {
  payoutRunDue,
  payoutWeekOf,
  PLATFORM_BALANCE_LOW,
  retryFailedPayouts,
  runPayoutWeek,
  type PayoutGateway,
  type PayoutRunLogger,
  type PayoutRunResult,
} from '@shopnetic/payments';
import { emitAdminBell, type AdminBellPublisher } from '../payments/admin-bell.js';

export const PAYOUT_RUN_QUEUE_NAME = QueueName.PAYOUT_RUN;
export const PAYOUT_RUN_SCHEDULER_ID = 'payout-run-monday-0300-utc';
/** Monday 03:00 UTC, after the 02:30 reconciliation (plan/45 PO-T12). */
export const PAYOUT_RUN_PATTERN = '0 3 * * 1';

export interface WeeklyPayoutDeps {
  prisma: PrismaClient;
  gateway: PayoutGateway;
  logger: PayoutRunLogger;
  pubRedis?: AdminBellPublisher;
  dispatch?: (job: NotificationDispatchJob) => Promise<unknown>;
  /** Seller app base URL, for the link in the email. */
  sellerWebUrl: string;
  now?: Date;
}

/** Seller "payout sent" (bell + email) and admin bells for what needs a look (PO-T24). */
export async function announcePayoutRun(
  deps: Pick<WeeklyPayoutDeps, 'pubRedis' | 'dispatch' | 'sellerWebUrl' | 'logger'>,
  result: PayoutRunResult,
  now: Date,
): Promise<void> {
  for (const p of result.sent) {
    if (!deps.dispatch || !p.accountId) continue;
    const amountText = formatMoney(Number(p.amountMinor), 'USD', 'en-US');
    try {
      await deps.dispatch({
        eventId: `payout_sent:${p.payoutId}`,
        eventKey: 'seller.payout_sent',
        accountIds: [p.accountId],
        payload: {
          payoutId: p.payoutId,
          amountMinor: Number(p.amountMinor),
          currency: 'USD',
          amountText,
          dateText: now.toISOString().slice(0, 10),
          balanceLink: `${deps.sellerWebUrl}/en/balance`,
          _fallbackSubject: `Payout sent: ${amountText}`,
          _fallbackText: `Shopnetic sent ${amountText} to your Stripe account.`,
          _inAppPayload: {
            payoutId: p.payoutId,
            amountMinor: Number(p.amountMinor),
            currency: 'USD',
          },
        },
      });
    } catch (err: unknown) {
      deps.logger.warn(
        { payoutId: p.payoutId, err: err instanceof Error ? err.message : String(err) },
        'payout sent notification not queued',
      );
    }
  }

  const lowBalance = result.failed.filter((f) => f.failureCode === PLATFORM_BALANCE_LOW).length;
  const otherFailed = result.failed.length - lowBalance;
  if (lowBalance > 0) {
    await emitAdminBell(
      deps.pubRedis,
      {
        kind: DomainEvent.PAYMENT_PAYOUT_ALERT,
        title: `Payouts ${result.week}: platform Stripe balance too low for ${lowBalance} ${lowBalance === 1 ? 'seller' : 'sellers'}`,
        targetType: 'seller',
        link: '/payments/payouts',
      },
      'queue:payouts',
    );
  }
  if (otherFailed > 0 || result.skipped.length > 0) {
    await emitAdminBell(
      deps.pubRedis,
      {
        kind: DomainEvent.PAYMENT_PAYOUT_ALERT,
        title: `Payouts ${result.week}: ${result.sent.length} sent, ${otherFailed} failed, ${result.skipped.length} skipped`,
        targetType: 'seller',
        link: '/payments/payouts',
      },
      'queue:payouts',
    );
  }
  if (result.owedOverdue.length > 0) {
    await emitAdminBell(
      deps.pubRedis,
      {
        kind: DomainEvent.PAYMENT_PAYOUT_ALERT,
        title: `${result.owedOverdue.length} ${result.owedOverdue.length === 1 ? 'seller owes' : 'sellers owe'} money for more than 30 days; payouts on hold`,
        targetType: 'seller',
        link: '/payments/payouts',
      },
      'queue:payouts',
    );
  }
}

/** The weekly job, the CLI and the start-up catch-up all come here (PO-T12, PO-T16). */
export async function runWeeklyPayouts(
  deps: WeeklyPayoutDeps & { week?: Date; retryOnly?: boolean },
): Promise<PayoutRunResult> {
  const now = deps.now ?? new Date();
  const week = deps.week ?? payoutWeekOf(now);
  const result = deps.retryOnly
    ? await retryFailedPayouts({
        prisma: deps.prisma,
        gateway: deps.gateway,
        logger: deps.logger,
        now,
        week,
      })
    : await runPayoutWeek({
        prisma: deps.prisma,
        gateway: deps.gateway,
        logger: deps.logger,
        now,
        week,
      });
  await announcePayoutRun(deps, result, now);
  return result;
}

/**
 * At worker start (PO-T12): when this week's run is due and has no `done` row, run it. A `done`
 * or fresh `running` week is left alone by the claim.
 */
export async function payoutRunCatchup(deps: WeeklyPayoutDeps): Promise<PayoutRunResult | null> {
  const now = deps.now ?? new Date();
  if (!payoutRunDue(now)) return null;
  const week = payoutWeekOf(now);
  const existing = await deps.prisma.payoutRun.findUnique({
    where: { week },
    select: { status: true },
  });
  if (existing?.status === 'done') return null;
  return runWeeklyPayouts({ ...deps, week, now });
}
