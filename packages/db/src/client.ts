import { PrismaClient } from '@prisma/client';
import { DB_POOL_SIZE, poolOptions } from './pool.js';

/**
 * Prisma client singleton (plan/01-tech-stack.md, plan/25 section 3.6).
 *
 * One instance per process. In dev the instance is stashed on `globalThis` so a
 * watch-mode reload does not open a new pool each time. In prod the connection
 * string points at PgBouncer (transaction pooling); pool caps are per service
 * (`DB_POOL_SIZE`). The first caller decides the size.
 */
const globalForPrisma = globalThis as typeof globalThis & { __shopneticPrisma?: PrismaClient };

export function getPrismaClient(poolSize: number = DB_POOL_SIZE.script): PrismaClient {
  if (globalForPrisma.__shopneticPrisma) return globalForPrisma.__shopneticPrisma;

  const client = new PrismaClient({ log: ['warn', 'error'], ...poolOptions(poolSize) });

  if (process.env['NODE_ENV'] !== 'production') {
    globalForPrisma.__shopneticPrisma = client;
  }
  return client;
}

export { PrismaClient };
export type { Prisma } from '@prisma/client';
