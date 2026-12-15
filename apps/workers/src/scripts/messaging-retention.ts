import { PrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import { loadWorkersEnv } from '../config/env.js';
import { createStorageCleaner } from '../media/media-cleanup-processor.js';
import { runMessagingRetention } from '../messaging/retention.js';

async function main() {
  const env = loadWorkersEnv();
  const prisma = new PrismaClient();
  const log = createLogger({ service: 'messaging-retention-cli' });
  try {
    const summary = await runMessagingRetention(prisma, createStorageCleaner(env), {
      returnWindowDays: env.RETURN_WINDOW_DAYS,
      onError: (threadId, err) =>
        log.warn(
          { threadId, err: err instanceof Error ? err.message : String(err) },
          'messaging-retention: thread failed',
        ),
    });
    log.info(summary, 'messaging-retention CLI complete');
  } finally {
    await prisma.$disconnect();
  }
}

void main();
