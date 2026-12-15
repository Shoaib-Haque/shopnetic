import { getPrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import { runMessagingReplyStats } from '../messaging/reply-stats.js';

const log = createLogger({ service: 'messaging-reply-stats-cli' });

async function main(): Promise<void> {
  const prisma = getPrismaClient();
  try {
    const summary = await runMessagingReplyStats(prisma);
    log.info(summary, 'messaging-reply-stats CLI complete');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  log.error(
    { err: err instanceof Error ? err.message : String(err) },
    'messaging-reply-stats CLI failed',
  );
  process.exit(1);
});
