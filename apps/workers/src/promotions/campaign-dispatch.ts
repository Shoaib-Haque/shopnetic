import {
  campaignReminderDuePayloadSchema,
  campaignSellerNoticePayloadSchema,
} from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';

/** Campaign notices: seller updates (CM-T12) and buyer campaign-started reminders (CM-T38). */
export function isCampaignDispatchEvent(eventType: string): boolean {
  return (
    eventType === DomainEvent.CAMPAIGN_SELLER_NOTICE ||
    eventType === DomainEvent.CAMPAIGN_REMINDER_DUE
  );
}

export function buildCampaignDispatchJobs(job: DomainEventJob): NotificationDispatchJob[] {
  if (job.eventType === DomainEvent.CAMPAIGN_REMINDER_DUE) {
    const parsed = campaignReminderDuePayloadSchema.safeParse(job.payload);
    if (!parsed.success) return [];
    const { accountId, campaignId, campaignSlug, campaignName, endsAt } = parsed.data;
    const text = `${campaignName} has started`;
    return [
      {
        eventId: job.id,
        eventKey: 'buyer.campaign_started',
        accountIds: [accountId],
        pushExpiresAt: endsAt,
        payload: {
          campaignId,
          campaignSlug,
          campaignName,
          url: `/en/campaigns/${campaignSlug}`,
          _fallbackSubject: text,
          _fallbackText: text,
          _inAppPayload: { campaignId, campaignSlug, campaignName },
        },
      },
    ];
  }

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
