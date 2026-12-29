import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { PrismaClient } from '@shopnetic/db';
import { QueueName, type NotificationDispatchJob } from '@shopnetic/events';
import { createLogger } from '@shopnetic/observability';
import { loadWorkersEnv } from '../config/env.js';
import { SEND_JOB_DEFAULTS } from '../mail/send-failure.js';
import { runMessagingUnansweredReminders } from '../messaging/unanswered.js';

async function main() {
  const env = loadWorkersEnv();
  const prisma = new PrismaClient();
  const log = createLogger({ service: 'messaging-unanswered-cli' });
  const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const notificationDispatchQueue = new Queue<NotificationDispatchJob>(
    QueueName.NOTIFICATION_DISPATCH,
    { connection, defaultJobOptions: SEND_JOB_DEFAULTS },
  );
  try {
    const summary = await runMessagingUnansweredReminders(prisma, notificationDispatchQueue);
    log.info(summary, 'messaging-unanswered CLI complete');
  } finally {
    await notificationDispatchQueue.close();
    await connection.quit();
    await prisma.$disconnect();
  }
}

void main();
