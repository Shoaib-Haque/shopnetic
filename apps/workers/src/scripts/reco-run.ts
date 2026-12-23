/**
 * CLI: run a recommendations job once (plan/52 RC-T21), for dev and review.
 *
 * Usage:
 *   pnpm --filter @shopnetic/workers reco:run -- --job=hourly|nightly
 */
import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import { runRecoHourly } from '../reco/reco-lists.js';
import { runRecoNightly } from '../reco/reco-pairs.js';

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
  const correlationId = `reco-run:${job}:${Date.now()}`;
  try {
    if (job === 'hourly') {
      const result = await runRecoHourly(prisma, new Date());
      log.info({ correlationId, ...result }, 'reco hourly lists done');
    } else {
      const result = await runRecoNightly(prisma, new Date());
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
  } finally {
    await prisma.$disconnect();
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
