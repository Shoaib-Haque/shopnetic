import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { QueueName, type VideoModerationJob } from '@shopnetic/events';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * Producer side for async video moderation via AWS Rekognition (plan/31-background-jobs-and-queues.md).
 * Dedicated ioredis connection with `maxRetriesPerRequest: null` and `lazyConnect: true`.
 * Enqueues video moderation jobs after a video media asset row is recorded.
 */
@Injectable()
export class VideoModerationQueueService implements OnModuleDestroy {
  private readonly connection: Redis;
  private readonly queue: Queue<VideoModerationJob>;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true });
    this.queue = new Queue<VideoModerationJob>(QueueName.VIDEO_MODERATION, {
      connection: this.connection,
    });
  }

  async enqueueVideoModeration(job: VideoModerationJob, delayMs = 0): Promise<void> {
    await this.queue.add('moderate-video', job, {
      ...(delayMs > 0 ? { delay: delayMs } : {}),
      attempts: 5,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 1000 },
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
