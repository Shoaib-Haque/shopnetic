import { Redis } from 'ioredis';
import { Queue, Worker } from 'bullmq';
import { createLogger } from '@shopnetic/observability';
import { QueueName, type VideoModerationJob, type VideoTranscodeJob } from '@shopnetic/events';
import { getPrismaClient } from '@shopnetic/db';
import { loadWorkersEnv } from './config/env.js';
import { createMailTransport, processMailJob } from './mail/mail-processor.js';
import { createStorageCleaner, processMediaCleanupJob } from './media/media-cleanup-processor.js';
import {
  createStorageValidator,
  processMediaValidationJob,
} from './media/media-validation-processor.js';
import {
  createImageVariantStorage,
  processImageVariantJob,
} from './media/image-variant-processor.js';
import { processVideoModerationJob } from './media/video-moderation-processor.js';
import {
  createVideoTranscodeStorage,
  processVideoTranscodeJob,
} from './media/video-transcode-processor.js';

/**
 * Background job processors (BullMQ) — payouts, emails, exports, reindex,
 * report rollups, retention sweeps land here as features need them. See
 * plan/17 section 5, plan/30 section 3, plan/31-background-jobs-and-queues.md.
 *
 * `apps/api` enqueues, this process consumes — split by role, not a staged
 * extraction (plan/31 section 3).
 */
const log = createLogger({ service: 'workers' });

function main(): void {
  const env = loadWorkersEnv();

  // A Worker's connection must set `maxRetriesPerRequest: null` for BullMQ's
  // blocking commands — a dedicated connection, not shared with anything else.
  const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const transporter = createMailTransport(env);

  const mailWorker = new Worker(QueueName.MAIL, processMailJob(transporter, env), {
    connection,
    concurrency: 5,
  });
  mailWorker.on('completed', (job) => log.info({ jobId: job.id }, 'mail job sent'));
  mailWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'mail job failed'),
  );

  const prisma = getPrismaClient();
  const storageCleaner = createStorageCleaner(env);

  const mediaCleanupWorker = new Worker(
    QueueName.MEDIA_CLEANUP,
    processMediaCleanupJob(storageCleaner, prisma),
    {
      connection,
      concurrency: 1,
    },
  );
  mediaCleanupWorker.on('completed', (job, result) =>
    log.info({ jobId: job.id, result }, 'media cleanup job completed'),
  );
  mediaCleanupWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'media cleanup job failed'),
  );

  const storageValidator = createStorageValidator(env);
  const mediaValidationWorker = new Worker(
    QueueName.MEDIA_VALIDATION,
    processMediaValidationJob(storageValidator, prisma),
    {
      connection,
      concurrency: 5,
    },
  );
  mediaValidationWorker.on('completed', (job, result) =>
    log.info({ jobId: job.id, result }, 'media validation job completed'),
  );
  mediaValidationWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'media validation job failed'),
  );

  const imageVariantStorage = createImageVariantStorage(env);
  const imageVariantWorker = new Worker(
    QueueName.IMAGE_VARIANTS,
    processImageVariantJob(imageVariantStorage, prisma, env.STORAGE_PUBLIC_BASE_URL),
    {
      connection,
      concurrency: 5,
    },
  );
  imageVariantWorker.on('completed', (job, result) =>
    log.info({ jobId: job.id, result }, 'image variant job completed'),
  );
  imageVariantWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'image variant job failed'),
  );

  const videoTranscodeQueue = new Queue<VideoTranscodeJob>(QueueName.VIDEO_TRANSCODE, {
    connection,
  });
  const enqueueVideoTranscode = async (job: VideoTranscodeJob) => {
    await videoTranscodeQueue.add('transcode-video', job, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
    });
  };

  const videoModerationQueue = new Queue<VideoModerationJob>(QueueName.VIDEO_MODERATION, {
    connection,
  });
  const enqueueVideoFollowUp = async (job: VideoModerationJob, delayMs: number) => {
    await videoModerationQueue.add('moderate-video', job, { delay: delayMs });
  };

  const videoModerationWorker = new Worker(
    QueueName.VIDEO_MODERATION,
    processVideoModerationJob(
      storageValidator,
      prisma,
      env,
      enqueueVideoFollowUp,
      enqueueVideoTranscode,
    ),
    {
      connection,
      concurrency: 5,
    },
  );
  videoModerationWorker.on('completed', (job, result) =>
    log.info({ jobId: job.id, result }, 'video moderation job completed'),
  );
  videoModerationWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'video moderation job failed'),
  );

  const videoTranscodeStorage = createVideoTranscodeStorage(env);
  const videoTranscodeWorker = new Worker(
    QueueName.VIDEO_TRANSCODE,
    processVideoTranscodeJob(videoTranscodeStorage, prisma),
    {
      connection,
      concurrency: 2,
    },
  );
  videoTranscodeWorker.on('completed', (job, result) =>
    log.info({ jobId: job.id, result }, 'video transcode job completed'),
  );
  videoTranscodeWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'video transcode job failed'),
  );

  log.info(
    'workers started — mail, media cleanup, media validation, image variants, video moderation, and video transcode queues active',
  );
}

main();
