import { formatMoney, walletCashoutEventPayloadSchema } from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';

/** plan/47 RT4 (RT-P4): the buyer hears when a cash-out is paid or cancelled. */
export function isWalletDispatchEvent(eventType: string): boolean {
  return (
    eventType === DomainEvent.WALLET_CASHOUT_PAID ||
    eventType === DomainEvent.WALLET_CASHOUT_CANCELLED
  );
}

/** "December 9, 2026" from a YYYY-MM-DD day. */
const dayText = (day: string): string =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00.000Z`),
  );

export function buildWalletDispatchJobs(
  job: DomainEventJob,
  links: { wallet: string },
): NotificationDispatchJob[] {
  const parsed = walletCashoutEventPayloadSchema.safeParse(job.payload);
  if (!parsed.success) return [];
  const p = parsed.data;
  const amountFormatted = formatMoney(p.amountMinor, p.currency, 'en');
  const walletLink = `Your wallet: ${links.wallet}`;
  const inApp = { cashoutId: p.cashoutId, amountMinor: p.amountMinor, currency: p.currency };
  const correlationId = job.headers?.['correlationId'];
  const base = {
    eventId: job.id,
    accountIds: [p.buyerAccountId],
    ...(typeof correlationId === 'string' ? { correlationId } : {}),
  };
  if (job.eventType === DomainEvent.WALLET_CASHOUT_PAID) {
    const paidOn = p.paidOn ? dayText(p.paidOn) : '';
    const reference = p.reference ?? '';
    return [
      {
        ...base,
        eventKey: 'buyer.wallet_cashout_paid',
        payload: {
          locale: 'en',
          ...inApp,
          amountFormatted,
          paidOn,
          reference,
          walletLink,
          _inAppPayload: inApp,
          _fallbackSubject: `Your wallet cash-out of ${amountFormatted} was paid`,
          _fallbackText: `Shopnetic paid your wallet cash-out of ${amountFormatted} on ${paidOn} (reference ${reference}). It may take a few days to reach you.\n\n${walletLink}\n`,
        },
      },
    ];
  }
  if (job.eventType === DomainEvent.WALLET_CASHOUT_CANCELLED) {
    const reason = p.reason ?? '';
    return [
      {
        ...base,
        eventKey: 'buyer.wallet_cashout_cancelled',
        payload: {
          locale: 'en',
          ...inApp,
          amountFormatted,
          reason,
          walletLink,
          _inAppPayload: inApp,
          _fallbackSubject: `Your wallet cash-out of ${amountFormatted} was cancelled`,
          _fallbackText: `Shopnetic cancelled your wallet cash-out request of ${amountFormatted}. The money is still in your wallet.\n\nReason: ${reason}\n\n${walletLink}\n`,
        },
      },
    ];
  }
  return [];
}
