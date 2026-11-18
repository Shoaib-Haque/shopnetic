import type { Prisma } from '@shopnetic/db';

export const CART_PURGE_QUEUE_NAME = 'cart-purge-sweep';
export const CART_PURGE_SCHEDULER_ID = 'cart-purge-daily';

export interface CartPurgeLogger {
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
}

export interface CartPurgePrismaClient {
  cart: {
    deleteMany(args: { where: Prisma.CartWhereInput }): Promise<{ count: number }>;
  };
  savedItem: {
    deleteMany(args: { where: Prisma.SavedItemWhereInput }): Promise<{ count: number }>;
  };
}

export interface SweepAbandonedGuestCartsParams {
  prisma: CartPurgePrismaClient;
  retentionDays?: number;
  logger?: CartPurgeLogger;
  now?: Date;
}

export interface SweepAbandonedGuestCartsResult {
  deletedCarts: number;
  deletedSavedItems: number;
  cutoff: Date;
}

/**
 * Sweeps and hard-deletes abandoned guest carts and saved items whose updatedAt
 * is older than retentionDays (default 30 days).
 *
 * Rules:
 * - Only targets anonymous rows: `accountId IS NULL AND anonTokenHash IS NOT NULL`.
 * - Never touches buyer carts or saved items.
 * - Active guest shopping updates `updatedAt` on every item mutation, keeping active carts alive.
 */
export async function sweepAbandonedGuestCarts({
  prisma,
  retentionDays = 30,
  logger,
  now = new Date(),
}: SweepAbandonedGuestCartsParams): Promise<SweepAbandonedGuestCartsResult> {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

  const cartsResult = await prisma.cart.deleteMany({
    where: {
      accountId: null,
      anonTokenHash: { not: null },
      status: 'active',
      updatedAt: { lt: cutoff },
    },
  });

  const savedResult = await prisma.savedItem.deleteMany({
    where: {
      accountId: null,
      anonTokenHash: { not: null },
      updatedAt: { lt: cutoff },
    },
  });

  logger?.info(
    {
      deletedCarts: cartsResult.count,
      deletedSavedItems: savedResult.count,
      cutoff: cutoff.toISOString(),
    },
    'Abandoned guest carts swept',
  );

  return {
    deletedCarts: cartsResult.count,
    deletedSavedItems: savedResult.count,
    cutoff,
  };
}
