import { buyerStatusChangedPayloadSchema, type BuyerAction } from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';

/** plan/43 BM-D8: one email per suspend, ban, reinstate or unban. */
export function isBuyerDispatchEvent(eventType: string): boolean {
  return eventType === DomainEvent.BUYER_STATUS_CHANGED;
}

const CASE: Record<BuyerAction, string> = {
  suspend: 'suspended',
  ban: 'banned',
  reinstate: 'reinstated',
  unban: 'unbanned',
};

const FALLBACK_SUBJECT: Record<BuyerAction, string> = {
  suspend: 'Your Shopnetic account is suspended',
  ban: 'Your Shopnetic account is closed',
  reinstate: 'Your Shopnetic account is active again',
  unban: 'Your Shopnetic account is open again',
};

/**
 * Builds the account-status email. Only the optional "note to the buyer" goes in it; the staff
 * reason stays in the audit log (BM-D8).
 */
export function buildBuyerDispatchJobs(
  job: DomainEventJob,
  links: { signIn: string },
): NotificationDispatchJob[] {
  const parsed = buyerStatusChangedPayloadSchema.safeParse(job.payload);
  if (!parsed.success) return [];
  const { accountId, action, noteToBuyer } = parsed.data;
  const note = noteToBuyer ? `Note from Shopnetic: ${noteToBuyer}\n\n` : '';
  const correlationId =
    job.headers && typeof job.headers['correlationId'] === 'string'
      ? job.headers['correlationId']
      : undefined;
  return [
    {
      eventId: job.id,
      eventKey: `buyer.account_status.${CASE[action]}`,
      accountIds: [accountId],
      payload: {
        locale: 'en',
        noteToBuyer: note,
        signInLink: `Sign in: ${links.signIn}`,
        _skipInApp: true,
        _fallbackSubject: FALLBACK_SUBJECT[action],
        _fallbackText: `${FALLBACK_SUBJECT[action]}.\n\n${note}`,
      },
      ...(correlationId ? { correlationId } : {}),
    },
  ];
}
