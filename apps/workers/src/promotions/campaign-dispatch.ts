import { campaignSellerNoticePayloadSchema } from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';

/** Campaign news for a seller (plan/49 CM-T12): bell only. */
export function isCampaignDispatchEvent(eventType: string): boolean {
  return eventType === DomainEvent.CAMPAIGN_SELLER_NOTICE;
}

export function buildCampaignDispatchJobs(job: DomainEventJob): NotificationDispatchJob[] {
  const parsed = campaignSellerNoticePayloadSchema.safeParse(job.payload);
  if (!parsed.success) return [];
  const { accountId, change, ...rest } = parsed.data;
  return [
    {
      eventId: job.id,
      eventKey: 'seller.campaign_update',
      accountIds: [accountId],
      payload: {
        campaignName: rest.campaignName,
        _inAppPayload: { ...rest, campaignChange: change },
      },
    },
  ];
}
