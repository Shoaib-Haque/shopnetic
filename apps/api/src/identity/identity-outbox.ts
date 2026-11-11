import type { Prisma } from '@shopnetic/db';

export interface IdentityOutboxWriterClient {
  outbox: {
    create: (args: {
      data: {
        aggregateType: string;
        aggregateId: string;
        eventType: string;
        payload: Prisma.InputJsonValue;
      };
    }) => Promise<unknown>;
  };
}

/** Write an `identity.outbox` row inside the same transaction as the mutation. */
export async function writeIdentityOutbox(
  tx: Prisma.TransactionClient | IdentityOutboxWriterClient,
  aggregateType: string,
  eventType: string,
  aggregateId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await tx.outbox.create({
    data: { aggregateType, aggregateId, eventType, payload: payload as Prisma.InputJsonValue },
  });
}
