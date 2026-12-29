import {
  Global,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { MailQueueService } from './mail-queue.service.js';
import { MediaCleanupQueueService } from './media-cleanup-queue.service.js';
import { MediaValidationQueueService } from './media-validation-queue.service.js';
import { ImageVariantQueueService } from './image-variant-queue.service.js';
import { ImageBackgroundQueueService } from './image-background-queue.service.js';
import { VideoModerationQueueService } from './video-moderation-queue.service.js';
import { VideoTranscodeQueueService } from './video-transcode-queue.service.js';
import { BulkImportQueueService } from './bulk-import-queue.service.js';
import { SearchIndexQueueService } from './search-index-queue.service.js';
import { StripeEventsQueueService } from './stripe-events-queue.service.js';
import { PayoutRunQueueService } from './payout-run-queue.service.js';
import { CarrierTrackingQueueService } from './carrier-tracking-queue.service.js';

/** Global — every context that needs to enqueue a job depends on this
 * (mirrors `RedisModule`'s shape; plan/31 section 3). */
@Global()
@Module({
  providers: [
    MailQueueService,
    MediaCleanupQueueService,
    MediaValidationQueueService,
    ImageVariantQueueService,
    ImageBackgroundQueueService,
    VideoModerationQueueService,
    VideoTranscodeQueueService,
    BulkImportQueueService,
    SearchIndexQueueService,
    StripeEventsQueueService,
    PayoutRunQueueService,
    CarrierTrackingQueueService,
  ],
  exports: [
    MailQueueService,
    MediaCleanupQueueService,
    MediaValidationQueueService,
    ImageVariantQueueService,
    ImageBackgroundQueueService,
    VideoModerationQueueService,
    VideoTranscodeQueueService,
    BulkImportQueueService,
    SearchIndexQueueService,
    StripeEventsQueueService,
    PayoutRunQueueService,
    CarrierTrackingQueueService,
  ],
})
export class QueueModule implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(QueueModule.name);

  private scheduleCheck: NodeJS.Timeout | null = null;

  constructor(private readonly mediaCleanupQueue: MediaCleanupQueueService) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.mediaCleanupQueue.scheduleRecurringSweep(3_600_000).catch((err: unknown) => {
      this.logger.error('Failed to schedule recurring media cleanup sweep at bootstrap', err);
    });
    this.scheduleCheck = setInterval(() => {
      this.mediaCleanupQueue.ensureRecurringSweep().catch((err: unknown) => {
        this.logger.warn(`media cleanup schedule not checked: ${String(err)}`);
      });
    }, 5 * 60_000);
  }

  onModuleDestroy(): void {
    if (this.scheduleCheck) clearInterval(this.scheduleCheck);
  }
}
