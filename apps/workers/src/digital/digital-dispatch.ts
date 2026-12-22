import {
  digitalAccessEndingPayloadSchema,
  digitalFileRefusedPayloadSchema,
  digitalLowKeysPayloadSchema,
} from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';

const DIGITAL_EVENTS: ReadonlySet<string> = new Set([
  DomainEvent.DIGITAL_FILE_REFUSED,
  DomainEvent.DIGITAL_ACCESS_ENDING,
  DomainEvent.DIGITAL_LOW_KEYS,
]);

/** Digital goods notices (plan/51 DG-T21) that are not about a placed order's payment. */
export function isDigitalDispatchEvent(eventType: string): boolean {
  return DIGITAL_EVENTS.has(eventType);
}

function dateOnly(iso: string): string {
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(iso),
  );
}

export function buildDigitalDispatchJobs(
  job: DomainEventJob,
  links: { sellerWebUrl: string; appWebUrl: string },
): NotificationDispatchJob[] {
  if (job.eventType === DomainEvent.DIGITAL_ACCESS_ENDING) {
    const parsed = digitalAccessEndingPayloadSchema.safeParse(job.payload);
    if (!parsed.success) return [];
    const p = parsed.data;
    const endsOn = dateOnly(p.endsAt);
    const buyerLink = `${links.appWebUrl}/en/account/downloads`;
    const itemsText = p.titles.map((t) => `- ${t}`).join('\n');
    const inApp = { orderId: p.orderId, subOrderId: p.subOrderId, orderNumber: p.orderNumber };
    return [
      {
        eventId: job.id,
        eventKey: 'buyer.digital_access_ending',
        accountIds: [p.buyerAccountId],
        payload: {
          ...inApp,
          sellerName: p.sellerName,
          endsOn,
          itemsText,
          buyerLink,
          url: '/en/account/downloads',
          _inAppPayload: inApp,
          _fallbackSubject: `Order ${p.orderNumber}: download your files before ${endsOn}`,
          _fallbackText: `You can download your files from ${p.sellerName} until ${endsOn}. After that the download links stop working, so keep a copy of what you need.\n\n${itemsText}\n\n${buyerLink}\n`,
        },
      },
    ];
  }
  if (job.eventType === DomainEvent.DIGITAL_LOW_KEYS) {
    const parsed = digitalLowKeysPayloadSchema.safeParse(job.payload);
    if (!parsed.success) return [];
    const { accountId, offerId, title, keysLeft } = parsed.data;
    const sellerLink = `${links.sellerWebUrl}/en/offers?digital=${offerId}`;
    return [
      {
        eventId: job.id,
        eventKey: 'seller.digital_low_keys',
        accountIds: [accountId],
        payload: {
          offerId,
          title,
          keysLeft,
          sellerLink,
          _inAppPayload: { offerId, keysLeft },
          _fallbackSubject: `Keys running out: ${title}`,
          _fallbackText: `Only ${keysLeft} keys are left for ${title}. When none are left, the offer shows as out of stock.\n\nAdd keys to keep selling.\n\n${sellerLink}\n`,
        },
      },
    ];
  }
  const parsed = digitalFileRefusedPayloadSchema.safeParse(job.payload);
  if (!parsed.success) return [];
  const { accountId, offerId, fileName } = parsed.data;
  const sellerLink = `${links.sellerWebUrl}/en/offers?digital=${offerId}`;
  return [
    {
      eventId: job.id,
      eventKey: 'seller.digital_file_refused',
      accountIds: [accountId],
      payload: {
        offerId,
        fileName,
        sellerLink,
        _inAppPayload: { offerId, fileName },
        _fallbackSubject: `A file was refused: ${fileName}`,
        _fallbackText: `Our virus check refused the file ${fileName}. It cannot be sold.\n\nRemove it and upload a clean copy.\n\n${sellerLink}\n`,
      },
    },
  ];
}
