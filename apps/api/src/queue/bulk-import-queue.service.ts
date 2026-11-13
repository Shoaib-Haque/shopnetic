import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { QueueName, type BulkImportJob } from '@shopnetic/events';
import { API_ENV, type ApiEnv } from '../config/env.js';

@Injectable()
export class BulkImportQueueService implements OnModuleDestroy {
  private readonly connection: Redis;
  private readonly queue: Queue<BulkImportJob>;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true });
    this.queue = new Queue<BulkImportJob>(QueueName.BULK_IMPORT, {
      connection: this.connection,
    });
  }

  async enqueueBulkImport(job: BulkImportJob): Promise<void> {
    await this.queue.add('import', job, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 1000 },
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
