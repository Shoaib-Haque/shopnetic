import { sellerHealthNoticePayloadSchema, type SellerHealthMetricKey } from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';

/** plan/53 SD1 (SD-P12): account health ladder steps and appeal answers → seller bell + email. */
export function isSellerHealthDispatchEvent(eventType: string): boolean {
  return eventType === DomainEvent.SELLER_HEALTH_NOTICE;
}

const METRIC_NAME: Record<SellerHealthMetricKey, string> = {
  odr: 'Order defect rate',
  lsr: 'Late shipment rate',
  cr: 'Cancellation rate',
  vtr: 'Valid tracking rate',
};

/** "Order defect rate and Late shipment rate". */
export function metricsText(keys: readonly SellerHealthMetricKey[]): string {
  const names = keys.map((k) => METRIC_NAME[k]);
  if (names.length === 0) return 'A health number';
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`;
}

function longDay(iso: string | null): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${iso}T00:00:00Z`),
  );
}

export function buildSellerHealthDispatchJobs(
  job: DomainEventJob,
  links: { sellerWebUrl: string },
): NotificationDispatchJob[] {
  const parsed = sellerHealthNoticePayloadSchema.safeParse(job.payload);
  if (!parsed.success) return [];
  const p = parsed.data;
  const healthLink = `${links.sellerWebUrl}/en/health`;
  const metrics = metricsText(p.metrics);
  const hideOn = longDay(p.hideOn);
  const outcome = p.kind === 'appeal_accepted' ? 'accepted' : 'rejected';
  const outcomeText = p.kind === 'appeal_accepted' ? 'accepted' : 'did not accept';

  const eventKey = {
    at_risk: 'seller.health_at_risk',
    warning: 'seller.health_warning',
    offers_hidden: 'seller.health_offers_hidden',
    offers_restored: 'seller.health_offers_restored',
    appeal_accepted: 'seller.appeal_decided',
    appeal_rejected: 'seller.appeal_decided',
  }[p.kind];
  const subject = {
    at_risk: 'Your Shopnetic account health is at risk',
    warning: 'Action needed: your Shopnetic account health is Poor',
    offers_hidden: 'Your offers are hidden from buyers',
    offers_restored: 'Your offers are back',
    appeal_accepted: 'Your appeal was answered',
    appeal_rejected: 'Your appeal was answered',
  }[p.kind];
  const text = {
    at_risk: `Close to the limit: ${metrics}. Look at your account health now to keep it in.`,
    warning: `Over the limit: ${metrics}. If this is still the case on ${hideOn}, your offers will be hidden from buyers until things improve.`,
    offers_hidden: `Your account health has been Poor for 14 days, so Shopnetic hid your offers from buyers (offers hidden: ${p.hiddenOfferCount}). Open parcels still need to be sent. Your offers come back after 7 days in a row of good health. You can also send one appeal.`,
    offers_restored: 'Your offers are visible to buyers again.',
    appeal_accepted: `Shopnetic accepted your appeal.\n\n${p.note ?? ''}`,
    appeal_rejected: `Shopnetic did not accept your appeal.\n\n${p.note ?? ''}`,
  }[p.kind];

  const inApp: Record<string, string | number> = {};
  if (p.hideOn) inApp['hideOn'] = p.hideOn;
  if (p.hiddenOfferCount > 0) inApp['count'] = p.hiddenOfferCount;
  if (p.metrics.length > 0) inApp['reason'] = metrics;
  if (p.kind === 'appeal_accepted' || p.kind === 'appeal_rejected')
    inApp['appealOutcome'] = outcome;
  const correlationId =
    job.headers && typeof job.headers['correlationId'] === 'string'
      ? job.headers['correlationId']
      : undefined;

  return [
    {
      eventId: job.id,
      eventKey,
      accountIds: [p.accountId],
      payload: {
        metricsText: metrics,
        hideOn,
        hiddenOfferCount: p.hiddenOfferCount,
        note: p.note ?? '',
        outcome,
        outcomeText,
        healthLink,
        _fallbackSubject: subject,
        _fallbackText: `${text}\n\n${healthLink}`,
        _inAppPayload: inApp,
      },
      ...(correlationId ? { correlationId } : {}),
    },
  ];
}
