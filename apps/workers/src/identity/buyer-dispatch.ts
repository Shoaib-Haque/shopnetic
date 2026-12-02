import {
  buyerDeletionChangedPayloadSchema,
  buyerStatusChangedPayloadSchema,
  type BuyerAction,
} from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';

/** plan/43 BM-D8: one email per suspend, ban, reinstate or unban; BM3b: deletion requested or cancelled. */
export function isBuyerDispatchEvent(eventType: string): boolean {
  return (
    eventType === DomainEvent.BUYER_STATUS_CHANGED ||
    eventType === DomainEvent.BUYER_DELETION_CHANGED
  );
}

/** "December 9, 2026": the day the account is deleted (UTC, like the points expiry email). */
export const deletionDay = (iso: string): string =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(iso));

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
  if (job.eventType === DomainEvent.BUYER_DELETION_CHANGED) return deletionJobs(job, links);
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

function correlationOf(job: DomainEventJob): { correlationId?: string } {
  const id = job.headers?.['correlationId'];
  return typeof id === 'string' ? { correlationId: id } : {};
}

/** plan/43 BM3b: "will be deleted on …" and "will not be deleted" (locked email). */
function deletionJobs(job: DomainEventJob, links: { signIn: string }): NotificationDispatchJob[] {
  const parsed = buyerDeletionChangedPayloadSchema.safeParse(job.payload);
  if (!parsed.success) return [];
  const { accountId, kind, deletionDueAt } = parsed.data;
  if (kind === 'requested' && !deletionDueAt) return [];
  const dueOn = deletionDueAt ? deletionDay(deletionDueAt) : '';
  const subject =
    kind === 'requested'
      ? `Your Shopnetic account will be deleted on ${dueOn}`
      : 'Your Shopnetic account will not be deleted';
  return [
    {
      eventId: job.id,
      eventKey: `buyer.account_deletion.${kind}`,
      accountIds: [accountId],
      payload: {
        locale: 'en',
        dueOn,
        signInLink: `Sign in: ${links.signIn}`,
        _skipInApp: true,
        _fallbackSubject: subject,
        _fallbackText:
          kind === 'requested'
            ? `You asked us to delete your Shopnetic account. It will be deleted on ${dueOn}, and you have been signed out on every device.\n\nChanged your mind? Sign in before then and choose to keep your account.\n\nSign in: ${links.signIn}\n`
            : 'You signed in and kept your Shopnetic account, so it will not be deleted.\n',
      },
      ...correlationOf(job),
    },
  ];
}
