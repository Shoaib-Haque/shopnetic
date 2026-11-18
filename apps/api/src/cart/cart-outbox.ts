import type { Prisma } from '@shopnetic/db';

/** Write a `cart.outbox` row inside the same transaction as the mutation. */
export async function writeCartOutbox(
  tx: Prisma.TransactionClient,
  aggregateType: string,
  eventType: string,
  aggregateId: string,
  payload: Record<string, unknown>,
  headers?: Record<string, unknown>,
): Promise<void> {
  await tx.cartOutbox.create({
    data: {
      aggregateType,
      aggregateId,
      eventType,
      payload: payload as Prisma.InputJsonValue,
      ...(headers !== undefined ? { headers: headers as Prisma.InputJsonValue } : {}),
    },
  });
}
