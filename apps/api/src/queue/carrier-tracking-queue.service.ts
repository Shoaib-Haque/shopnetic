import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { QueueName, type CarrierTrackingJob } from '@shopnetic/events';
import { API_ENV, type ApiEnv } from '../config/env.js';

@Injectable()
export class CarrierTrackingQueueService implements OnModuleDestroy {
  private readonly connection: Redis;
  private readonly queue: Queue<CarrierTrackingJob>;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true });
    this.queue = new Queue<CarrierTrackingJob>(QueueName.CARRIER_TRACKING, {
      connection: this.connection,
    });
  }

  async removeFailed(eventRef: string): Promise<void> {
    const existing = await this.queue.getJob(eventRef).catch(() => undefined);
    if (existing && (await existing.isFailed().catch(() => false))) {
      await existing.remove().catch(() => {});
    }
  }

  async enqueue(payload: CarrierTrackingJob): Promise<void> {
    await this.queue.add('process', payload, {
      jobId: payload.eventRef,
      attempts: 5,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 5000 },
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
