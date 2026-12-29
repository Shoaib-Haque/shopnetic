import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { QueueName, type SearchIndexJob } from '@shopnetic/events';
import { API_ENV, type ApiEnv } from '../config/env.js';

@Injectable()
export class SearchIndexQueueService implements OnModuleDestroy {
  private readonly connection: Redis;
  private readonly queue: Queue<SearchIndexJob>;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true });
    this.queue = new Queue<SearchIndexJob>(QueueName.SEARCH_INDEX, {
      connection: this.connection,
    });
  }

  async enqueue(job: SearchIndexJob): Promise<void> {
    await this.queue.add(job.action, job, {
      // About 4 minutes of tries; the nightly reindex repairs what is still missed (RV-146).
      attempts: 8,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 1000 },
    });
  }

  async enqueueReindexAll(): Promise<void> {
    await this.enqueue({ action: 'reindex_all', timestamp: new Date().toISOString() });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
