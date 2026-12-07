import { formatMoney, sellerPayoutChangedPayloadSchema } from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';

/** Admin changes to a seller's payouts (plan/45 P3, PO-T24): seller bell + email. */
export function isSellerPayoutDispatchEvent(eventType: string): boolean {
  return eventType === DomainEvent.SELLER_PAYOUT_CHANGED;
}

const EVENT_KEY = {
  held: 'seller.payout_held',
  hold_released: 'seller.payout_hold_released',
  reserve_changed: 'seller.payout_reserve_changed',
  outside_recorded: 'seller.payout_outside_recorded',
} as const;

/** "Shopnetic now holds 10 % of each payout for 30 days." / "…turned off". */
export function reserveText(percent: number, days: number | null): string {
  if (percent <= 0 || days === null) return 'Shopnetic turned off the reserve on your payouts.';
  return `Shopnetic now holds ${percent}% of each released sale for ${days} ${days === 1 ? 'day' : 'days'} before it can be paid out.`;
}

export function buildSellerPayoutDispatchJobs(
  job: DomainEventJob,
  links: { sellerWebUrl: string },
): NotificationDispatchJob[] {
  const parsed = sellerPayoutChangedPayloadSchema.safeParse(job.payload);
  if (!parsed.success) return [];
  const p = parsed.data;
  const balanceLink = `${links.sellerWebUrl}/en/balance`;
  const reason = p.reason ?? '';
  const amountText = p.amountMinor !== null ? formatMoney(p.amountMinor, 'USD', 'en-US') : '';
  const reserve =
    p.kind === 'reserve_changed' ? reserveText(p.reservePercent ?? 0, p.reserveDays) : '';

  const subject = {
    held: 'Your Shopnetic payouts are on hold',
    hold_released: 'Your Shopnetic payouts are back on',
    reserve_changed: 'Your payout reserve changed',
    outside_recorded: `Payment recorded: ${amountText}`,
  }[p.kind];
  const text = {
    held: `Shopnetic put your payouts on hold. Reason: ${reason}`,
    hold_released: 'Shopnetic ended the hold on your payouts.',
    reserve_changed: `${reserve} Reason: ${reason}`,
    outside_recorded: `Shopnetic paid you ${amountText} outside Stripe (reference ${p.reference ?? ''}).`,
  }[p.kind];

  const inApp: Record<string, string | number> = {};
  if (p.reason) inApp['reason'] = p.reason;
  if (p.amountMinor !== null) {
    inApp['amountMinor'] = p.amountMinor;
    inApp['currency'] = 'USD';
  }
  if (p.payoutId) inApp['payoutId'] = p.payoutId;
  if (p.kind === 'reserve_changed') {
    inApp['reservePercent'] = p.reservePercent ?? 0;
    if (p.reserveDays !== null) inApp['reserveDays'] = p.reserveDays;
  }
  const correlationId =
    job.headers && typeof job.headers['correlationId'] === 'string'
      ? job.headers['correlationId']
      : undefined;

  return [
    {
      eventId: job.id,
      eventKey: EVENT_KEY[p.kind],
      accountIds: [p.accountId],
      payload: {
        reason,
        reserveText: reserve,
        amountText,
        reference: p.reference ?? '',
        balanceLink,
        _fallbackSubject: subject,
        _fallbackText: `${text}\n\n${balanceLink}`,
        _inAppPayload: inApp,
      },
      ...(correlationId ? { correlationId } : {}),
    },
  ];
}
