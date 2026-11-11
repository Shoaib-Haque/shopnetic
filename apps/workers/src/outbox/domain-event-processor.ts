import type { Job } from 'bullmq';
import type { DomainEventJob } from '@shopnetic/events';
import type { PrismaClient } from '@shopnetic/db';

export interface DomainEventLogger {
  info(msg: string): void;
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(msg: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(msg: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
  debug?(msg: string): void;
  debug?(obj: Record<string, unknown>, msg?: string): void;
}

export interface DomainEventDbClient {
  [key: string]: unknown;
}

export interface DomainEventProcessResult {
  handled: boolean;
  action: string;
  eventId: string;
  eventType: string;
}

export type DomainEventHandler = (
  job: DomainEventJob,
  log: DomainEventLogger,
  prisma: PrismaClient | DomainEventDbClient,
) => Promise<DomainEventProcessResult>;

/**
 * Handlers for `catalog.draft_*` domain events.
 *
 * NOTE: INVARIANT — STRICT NO-MAIL POLICY.
 * Proposer notification emails are delivered synchronously by `reviewDraft()`
 * in `apps/api/src/catalog/services/shadow-draft.service.ts` (plan/31 §4 deliberate
 * transactional shortcut).
 * This consumer is strictly a domain event sink for logging/audit telemetry,
 * search-indexer invalidation triggers, and future webhook dispatches.
 * It MUST NOT enqueue or send email.
 */
async function handleDraftApproved(
  job: DomainEventJob,
  log: DomainEventLogger,
): Promise<DomainEventProcessResult> {
  const payload = job.payload as {
    draftId?: string;
    productId?: string;
    ownerType?: string;
    ownerId?: string;
    proposedBy?: string;
    approvedBy?: string;
    version?: number;
  };

  log.info(
    {
      eventId: job.id,
      eventType: job.eventType,
      draftId: payload.draftId,
      productId: payload.productId,
      ownerType: payload.ownerType,
      ownerId: payload.ownerId,
      proposedBy: payload.proposedBy,
      approvedBy: payload.approvedBy,
      version: payload.version,
    },
    'Draft approved domain event consumed (telemetry & projection sink)',
  );

  return {
    handled: true,
    action: 'draft_approved_telemetry_recorded',
    eventId: job.id,
    eventType: job.eventType,
  };
}

async function handleDraftRejected(
  job: DomainEventJob,
  log: DomainEventLogger,
): Promise<DomainEventProcessResult> {
  const payload = job.payload as {
    draftId?: string;
    productId?: string;
    ownerType?: string;
    ownerId?: string;
    proposedBy?: string;
    rejectedBy?: string;
    rejectionReason?: string | null;
  };

  log.info(
    {
      eventId: job.id,
      eventType: job.eventType,
      draftId: payload.draftId,
      productId: payload.productId,
      ownerType: payload.ownerType,
      ownerId: payload.ownerId,
      proposedBy: payload.proposedBy,
      rejectedBy: payload.rejectedBy,
      hasRejectionReason: Boolean(payload.rejectionReason),
    },
    'Draft rejected domain event consumed (telemetry & projection sink)',
  );

  return {
    handled: true,
    action: 'draft_rejected_telemetry_recorded',
    eventId: job.id,
    eventType: job.eventType,
  };
}

async function handleDraftPartiallyApproved(
  job: DomainEventJob,
  log: DomainEventLogger,
): Promise<DomainEventProcessResult> {
  const payload = job.payload as {
    draftId?: string;
    productId?: string;
    ownerType?: string;
    ownerId?: string;
    approvedFields?: string[];
    rejectedFields?: string[];
    remainingFields?: string[];
    reviewedBy?: string;
  };

  log.info(
    {
      eventId: job.id,
      eventType: job.eventType,
      draftId: payload.draftId,
      productId: payload.productId,
      ownerType: payload.ownerType,
      ownerId: payload.ownerId,
      approvedCount: payload.approvedFields?.length ?? 0,
      rejectedCount: payload.rejectedFields?.length ?? 0,
      remainingCount: payload.remainingFields?.length ?? 0,
      reviewedBy: payload.reviewedBy,
    },
    'Draft partially approved domain event consumed (telemetry & projection sink)',
  );

  return {
    handled: true,
    action: 'draft_partially_approved_telemetry_recorded',
    eventId: job.id,
    eventType: job.eventType,
  };
}

async function handleDraftCancelled(
  job: DomainEventJob,
  log: DomainEventLogger,
): Promise<DomainEventProcessResult> {
  const payload = job.payload as {
    draftId?: string;
    productId?: string;
    reason?: string;
  };

  log.info(
    {
      eventId: job.id,
      eventType: job.eventType,
      draftId: payload.draftId,
      productId: payload.productId,
      reason: payload.reason,
    },
    'Draft cancelled domain event consumed (telemetry & projection sink)',
  );

  return {
    handled: true,
    action: 'draft_cancelled_telemetry_recorded',
    eventId: job.id,
    eventType: job.eventType,
  };
}

const EVENT_HANDLERS: Record<string, DomainEventHandler> = {
  'catalog.draft_approved': handleDraftApproved,
  'catalog.draft_rejected': handleDraftRejected,
  'catalog.draft_partially_approved': handleDraftPartiallyApproved,
  'catalog.draft_cancelled': handleDraftCancelled,
};

/**
 * BullMQ processor factory for `QueueName.DOMAIN_EVENTS`.
 */
export function processDomainEventJob(
  prisma: PrismaClient | DomainEventDbClient,
  log: DomainEventLogger,
): (job: Job<DomainEventJob>) => Promise<DomainEventProcessResult> {
  return async (job: Job<DomainEventJob>): Promise<DomainEventProcessResult> => {
    const data = job.data;
    const handler = EVENT_HANDLERS[data.eventType];

    if (handler) {
      return handler(data, log, prisma);
    }

    // Default sink for other domain events across all contexts
    log.info(
      {
        eventId: data.id,
        sourceSchema: data.sourceSchema,
        aggregateType: data.aggregateType,
        aggregateId: data.aggregateId,
        eventType: data.eventType,
      },
      'Domain event consumed (default telemetry sink)',
    );

    return {
      handled: true,
      action: 'default_telemetry_recorded',
      eventId: data.id,
      eventType: data.eventType,
    };
  };
}
