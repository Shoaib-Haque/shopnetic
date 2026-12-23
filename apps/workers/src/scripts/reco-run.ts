/**
 * CLI: run a recommendations job once (plan/52 RC-T21), for dev and review.
 *
 * Usage:
 *   pnpm --filter @shopnetic/workers reco:run -- --job=hourly|nightly
 */
import { pathToFileURL } from 'node:url';
import { Redis } from 'ioredis';
import { RECO_CACHE_VERSION_KEY } from '@shopnetic/contracts';
import { PrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import { loadWorkersEnv } from '../config/env.js';
import { runRecoHourly } from '../reco/reco-lists.js';
import { runRecoNightly } from '../reco/reco-pairs.js';
import { recordRecoJobRun } from '../reco/reco-job-run.js';

export type RecoJob = 'hourly' | 'nightly';

export function parseRecoRunArgs(argv: string[]): RecoJob {
  for (const arg of argv) {
    if (arg === '--job=hourly') return 'hourly';
    if (arg === '--job=nightly') return 'nightly';
  }
  throw new Error('Usage: reco:run -- --job=hourly|nightly');
}

async function main(): Promise<void> {
  const job = parseRecoRunArgs(process.argv.slice(2));
  const log = createLogger({ service: 'workers:reco-run' });
  const prisma = new PrismaClient();
  const redis = new Redis(loadWorkersEnv().REDIS_URL, { maxRetriesPerRequest: 2 });
  const correlationId = `reco-run:${job}:${Date.now()}`;
  try {
    const startedAt = new Date();
    if (job === 'hourly') {
      const result = await runRecoHourly(prisma, startedAt);
      const empty = await recordRecoJobRun(prisma, {
        job,
        startedAt,
        finishedAt: new Date(),
        written: result.written,
        failed: [],
        correlationId,
      });
      log.info({ correlationId, ...result, empty }, 'reco hourly lists done');
    } else {
      const result = await runRecoNightly(prisma, startedAt);
      const empty = await recordRecoJobRun(prisma, {
        job,
        startedAt,
        finishedAt: new Date(),
        written: result.written,
        failed: result.failed.map((f) => f.kind),
        correlationId,
      });
      if (empty.length > 0) log.warn({ correlationId, empty }, 'reco nightly kinds wrote nothing');
      for (const f of result.failed) {
        log.warn(
          { correlationId, kind: f.kind, err: f.error },
          'reco nightly kind failed, old rows kept',
        );
      }
      log.info(
        { correlationId, written: result.written, failed: result.failed.length, ms: result.ms },
        'reco nightly pairs done',
      );
      if (result.failed.length > 0) process.exitCode = 1;
    }
    // The API's rail cache keys carry this number: bumping it shows the new rows at once.
    await redis.incr(RECO_CACHE_VERSION_KEY);
  } finally {
    await prisma.$disconnect();
    redis.disconnect();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntrypoint) {
  main().catch((err: unknown) => {
    const log = createLogger({ service: 'workers:reco-run' });
    log.error({ err }, 'reco run failed');
    process.exit(1);
  });
}
