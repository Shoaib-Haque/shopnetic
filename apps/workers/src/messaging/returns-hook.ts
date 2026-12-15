import { z } from 'zod';
import { Prisma, type PrismaClient } from '@shopnetic/db';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import type { RETURN_LINE_KINDS } from '@shopnetic/contracts';

type ReturnLineKind = (typeof RETURN_LINE_KINDS)[number];

const RETURN_HOOK_EVENTS: ReadonlySet<string> = new Set([
  DomainEvent.RETURN_REQUESTED,
  DomainEvent.RETURN_CANCELLED,
  DomainEvent.RETURN_INSPECTED,
  DomainEvent.RETURN_REPLACEMENT_SENT,
  DomainEvent.RETURN_ESCALATED,
  DomainEvent.RETURN_ESCALATION_DECIDED,
  DomainEvent.RETURN_SENDING_BACK,
  DomainEvent.RETURN_SENT_BACK,
  DomainEvent.PAYMENT_REFUNDED,
]);

const payloadSchema = z.object({
  returnId: z.string().uuid().optional(),
  outcome: z.string().optional(),
  unavailable: z.boolean().optional(),
  failed: z.boolean().optional(),
  decision: z.string().optional(),
});
type HookPayload = z.infer<typeof payloadSchema>;

export function isMessagingReturnHookEvent(eventType: string): boolean {
  return RETURN_HOOK_EVENTS.has(eventType);
}

export type ReturnsHookDb = Pick<
  PrismaClient,
  'returnRequest' | 'messageThread' | 'message' | '$transaction'
>;

/** The event processor also runs with small fake databases (unit tests) that have no messaging. */
export function isReturnsHookDb(db: object): db is ReturnsHookDb {
  return 'returnRequest' in db && 'messageThread' in db && 'message' in db;
}

/** Which line an event becomes. The kind holds the variant, so the row needs no text (MS-T17). */
export function returnLineKind(eventType: string, p: HookPayload): ReturnLineKind | null {
  switch (eventType) {
    case DomainEvent.RETURN_REQUESTED:
      return 'return_requested';
    case DomainEvent.RETURN_CANCELLED:
      return 'return_cancelled';
    case DomainEvent.RETURN_INSPECTED:
      if (p.outcome === 'rejected') return 'return_inspected_rejected';
      return p.outcome === 'partly_rejected'
        ? 'return_inspected_partial'
        : 'return_inspected_accepted';
    case DomainEvent.RETURN_REPLACEMENT_SENT:
      if (p.unavailable) return 'return_replacement_unavailable';
      return p.failed ? 'return_replacement_failed' : 'return_replacement_sent';
    case DomainEvent.RETURN_ESCALATED:
      return 'return_escalated';
    case DomainEvent.RETURN_ESCALATION_DECIDED:
      return p.decision === 'refund' ? 'return_decided_refund' : 'return_decided_uphold';
    case DomainEvent.RETURN_SENDING_BACK:
      return 'return_sending_back';
    case DomainEvent.RETURN_SENT_BACK:
      return 'return_sent_back';
    case DomainEvent.PAYMENT_REFUNDED:
      return 'return_refunded';
    default:
      return null;
  }
}

const isUniqueViolation = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** The parcel the buyer first ordered: a replacement parcel has no thread of its own (MS-T1). */
async function originalParcel(prisma: ReturnsHookDb, returnId: string) {
  const seen = new Set<string>();
  let parcel: { id: string; sellerId: string; buyerAccountId: string } | null = null;
  let next: string | null = returnId;
  while (next && !seen.has(next)) {
    seen.add(next);
    const ret: {
      buyerAccountId: string;
      subOrder: { id: string; sellerId: string; replacementOfReturnId: string | null };
    } | null = await prisma.returnRequest.findUnique({
      where: { id: next },
      select: {
        buyerAccountId: true,
        subOrder: { select: { id: true, sellerId: true, replacementOfReturnId: true } },
      },
    });
    if (!ret) break;
    parcel = {
      id: ret.subOrder.id,
      sellerId: ret.subOrder.sellerId,
      buyerAccountId: ret.buyerAccountId,
    };
    next = ret.subOrder.replacementOfReturnId;
  }
  return parcel;
}

async function orderThreadId(
  prisma: ReturnsHookDb,
  parcel: { id: string; sellerId: string; buyerAccountId: string },
): Promise<string> {
  const where = { subOrderId: parcel.id };
  const existing = await prisma.messageThread.findUnique({ where, select: { id: true } });
  if (existing) return existing.id;
  try {
    const created = await prisma.messageThread.create({
      data: {
        kind: 'order',
        buyerAccountId: parcel.buyerAccountId,
        sellerId: parcel.sellerId,
        subOrderId: parcel.id,
      },
      select: { id: true },
    });
    return created.id;
  } catch (err) {
    // The buyer or another event made it a moment ago.
    if (!isUniqueViolation(err)) throw err;
    const raced = await prisma.messageThread.findUniqueOrThrow({ where, select: { id: true } });
    return raced.id;
  }
}

/**
 * plan/48 MS-D12, MS-T17: a return event adds one system line (kind + return id, no free text) to
 * the original parcel's order thread, making the thread when there is none. `source_event_id` is
 * unique, so a replayed event adds nothing. It emits no `messaging.message_sent`, so no bell.
 */
export async function appendMessagingReturnLine(
  prisma: ReturnsHookDb,
  job: DomainEventJob,
): Promise<{ added: boolean }> {
  const parsed = payloadSchema.safeParse(job.payload ?? {});
  const payload = parsed.success ? parsed.data : {};
  const systemKind = returnLineKind(job.eventType, payload);
  // A refund that is not for a return has no return id, and gets no line.
  if (!systemKind || !payload.returnId) return { added: false };
  const returnId = payload.returnId;

  const already = await prisma.message.findUnique({
    where: { sourceEventId: job.id },
    select: { id: true },
  });
  if (already) return { added: false };

  const parcel = await originalParcel(prisma, returnId);
  if (!parcel) return { added: false };
  const threadId = await orderThreadId(prisma, parcel);

  try {
    await prisma.$transaction(async (tx) => {
      const line = await tx.message.create({
        data: { threadId, senderKind: 'system', systemKind, returnId, sourceEventId: job.id },
        select: { createdAt: true },
      });
      await tx.messageThread.update({
        where: { id: threadId },
        data: { lastMessageAt: line.createdAt },
      });
    });
    return { added: true };
  } catch (err) {
    if (isUniqueViolation(err)) return { added: false };
    throw err;
  }
}
