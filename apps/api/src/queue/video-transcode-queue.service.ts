import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { QueueName, type VideoTranscodeJob } from '@shopnetic/events';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * Producer side for async video adaptive-bitrate transcoding (HLS + DASH).
 * Enqueues video transcode jobs for active videos.
 */
@Injectable()
export class VideoTranscodeQueueService implements OnModuleDestroy {
  private readonly connection: Redis;
  private readonly queue: Queue<VideoTranscodeJob>;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true });
    this.queue = new Queue<VideoTranscodeJob>(QueueName.VIDEO_TRANSCODE, {
      connection: this.connection,
    });
  }

  async enqueueVideoTranscode(job: VideoTranscodeJob): Promise<void> {
    await this.queue.add('transcode-video', job, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 1000 },
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
