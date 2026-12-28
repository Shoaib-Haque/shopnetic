import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import {
  IMAGE_BACKGROUND_JOB_OPTIONS,
  QueueName,
  type ImageBackgroundJob,
} from '@shopnetic/events';
import { API_ENV, type ApiEnv } from '../config/env.js';

/** Asks the workers to remove a photo's background (plan/54 SR9). */
@Injectable()
export class ImageBackgroundQueueService implements OnModuleDestroy {
  /** False = the workers have no model, so nothing may be queued. */
  readonly enabled: boolean;
  private readonly connection: Redis;
  private readonly queue: Queue<ImageBackgroundJob>;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.enabled = env.PHOTO_BACKGROUND_REMOVAL === 'true';
    this.connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true });
    this.queue = new Queue<ImageBackgroundJob>(QueueName.IMAGE_BACKGROUND, {
      connection: this.connection,
    });
  }

  async enqueue(job: ImageBackgroundJob): Promise<void> {
    await this.queue.add('remove', job, IMAGE_BACKGROUND_JOB_OPTIONS);
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
