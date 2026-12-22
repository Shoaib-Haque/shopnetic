import { digitalFileRefusedPayloadSchema } from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';

/** Digital goods notices to sellers (plan/51 DG-T21). */
export function isDigitalDispatchEvent(eventType: string): boolean {
  return eventType === DomainEvent.DIGITAL_FILE_REFUSED;
}

export function buildDigitalDispatchJobs(
  job: DomainEventJob,
  links: { sellerWebUrl: string },
): NotificationDispatchJob[] {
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
