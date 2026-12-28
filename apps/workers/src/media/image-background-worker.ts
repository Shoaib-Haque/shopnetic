import { existsSync } from 'node:fs';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import type { PrismaClient } from '@shopnetic/db';
import {
  IMAGE_BACKGROUND_JOB_OPTIONS,
  QueueName,
  type ImageBackgroundJob,
} from '@shopnetic/events';
import { createLogger } from '@shopnetic/observability';
import { processImageBackgroundJob, wantsBackgroundRemoved } from './background-processor.js';
import { createBackgroundRemover } from './background-remover.js';
import type { ImageVariantStorageDriver } from './image-variant-processor.js';

const log = createLogger({ service: 'image-background' });

/** The queue that removes photo backgrounds, one photo at a time (plan/54 SR9). */
export function startImageBackground(options: {
  connection: ConnectionOptions;
  prisma: Pick<PrismaClient, 'mediaAsset'>;
  storage: ImageVariantStorageDriver;
  publicBaseUrl: string;
  refreshSearch: (productId: string) => Promise<unknown>;
  modelPath: string;
  threads: number;
}) {
  const { connection, prisma, modelPath, threads } = options;
  if (!existsSync(modelPath)) {
    log.error({ modelPath }, 'BACKGROUND_MODEL_PATH: no such file, photo backgrounds stay');
  }
  const queue = new Queue<ImageBackgroundJob>(QueueName.IMAGE_BACKGROUND, { connection });
  const remover = createBackgroundRemover({ modelPath, threads });
  const worker = new Worker<ImageBackgroundJob>(
    QueueName.IMAGE_BACKGROUND,
    processImageBackgroundJob({ ...options, remover }),
    { connection, concurrency: 1 },
  );
  worker.on('completed', (job, result) =>
    log.info({ jobId: job.id, result }, 'image background job completed'),
  );
  worker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'image background job failed'),
  );

  return {
    /** Queues the photo when it is a main photo nobody decided about yet. */
    queue: async (mediaAssetId: string): Promise<void> => {
      if (!(await wantsBackgroundRemoved(prisma, mediaAssetId))) return;
      const row = await prisma.mediaAsset.findUnique({
        where: { id: mediaAssetId },
        select: { updatedAt: true },
      });
      if (!row) return;
      await queue.add('remove', { mediaAssetId }, IMAGE_BACKGROUND_JOB_OPTIONS);
      // After the job is safe in the queue, so no photo says "waiting" for nothing.
      await prisma.mediaAsset.updateMany({
        where: { id: mediaAssetId, backgroundState: null },
        data: { backgroundState: 'waiting', updatedAt: row.updatedAt },
      });
    },
    close: async (): Promise<void> => {
      remover.close();
      await worker.close();
      await queue.close();
    },
  };
}
