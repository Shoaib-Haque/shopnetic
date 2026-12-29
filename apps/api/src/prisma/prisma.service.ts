import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { DB_POOL_SIZE, poolOptions, PrismaClient } from '@shopnetic/db';

/**
 * The one Prisma client for the process, wired into Nest's lifecycle. Feature
 * services inject `PrismaService` and use it as the client.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({
      log: ['warn', 'error'],
      ...poolOptions(DB_POOL_SIZE.api),
      // Prisma waits 2 s for a free connection and gives a transaction 5 s. In a rush a short queue
      // is better than failed orders (RV-14).
      transactionOptions: { maxWait: 10_000, timeout: 15_000 },
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('database connected');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /** Cheap round-trip for readiness checks. Throws if the DB is unreachable. */
  async ping(): Promise<void> {
    await this.$queryRaw`SELECT 1`;
  }
}
