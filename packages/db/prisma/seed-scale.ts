/**
 * Standalone CLI entrypoint to seed 5,000+ products into an already-seeded
 * database (`pnpm --filter @shopnetic/db db:seed:scale`).
 */
import { createLogger } from '@shopnetic/observability';
import { loadDbEnv } from '../src/env.js';
import { getPrismaClient } from '../src/index.js';
import { createSeedCtx } from './seed/ctx.js';
import { seedScaleCatalog } from './seed/scale/scale-catalog.js';

async function main(): Promise<void> {
  loadDbEnv();
  const log = createLogger({ service: 'db-seed-scale' });
  const prisma = getPrismaClient();
  try {
    const ctx = createSeedCtx();
    await seedScaleCatalog(prisma, ctx, log);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
});
