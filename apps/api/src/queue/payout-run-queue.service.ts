import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { QueueName, type PayoutRunJob } from '@shopnetic/events';
import { API_ENV, type ApiEnv } from '../config/env.js';

/** Admin "Retry failed" hands the week to the workers' `payout-run` queue (plan/45 PO-T16). */
@Injectable()
export class PayoutRunQueueService implements OnModuleDestroy {
  private readonly connection: Redis;
  private readonly queue: Queue<PayoutRunJob>;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true });
    this.queue = new Queue<PayoutRunJob>(QueueName.PAYOUT_RUN, { connection: this.connection });
  }

  /** One retry job per week at a time: a second click while one waits adds nothing. */
  async enqueueRetry(week: string): Promise<void> {
    await this.queue.add(
      'retry',
      { week, retryOnly: true },
      {
        jobId: `retry_${week}`,
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
