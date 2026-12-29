import { Redis } from 'ioredis';
import { Queue, Worker, type Job } from 'bullmq';
import { createLogger } from '@shopnetic/observability';
import {
  QueueName,
  type CarrierTrackingJob,
  type DomainEventJob,
  type MailSendJob,
  type NotificationDispatchJob,
  type PayoutRunJob,
  type SearchIndexJob,
  type StripeEventJob,
  type VideoModerationJob,
  type VideoTranscodeJob,
} from '@shopnetic/events';
import { clearOutboxReceipt, DB_POOL_SIZE, getPrismaClient } from '@shopnetic/db';
import { RECO_CACHE_VERSION_KEY } from '@shopnetic/contracts';
import { documentPdf } from '@shopnetic/documents';
import { documentMessages } from '@shopnetic/i18n';
import {
  carrierConfigFromEnv,
  createCarrierProvider,
  createPaymentProvider,
  createStripeClient,
  previousMonthStart,
  settlePending,
  StripePaymentProvider,
} from '@shopnetic/payments';
import { loadWorkersEnv } from './config/env.js';
import { createEmailRenderer } from './mail/email-renderer.js';
import { createMailTransport, processMailJob } from './mail/mail-processor.js';
import { SEND_JOB_DEFAULTS, logSendFailure } from './mail/send-failure.js';
import { createStorageCleaner, processMediaCleanupJob } from './media/media-cleanup-processor.js';
import {
  createStorageValidator,
  processMediaValidationJob,
} from './media/media-validation-processor.js';
import {
  createImageVariantStorage,
  processImageVariantJob,
} from './media/image-variant-processor.js';
import { startImageBackground } from './media/image-background-worker.js';
import { processVideoModerationJob } from './media/video-moderation-processor.js';
import {
  createVideoTranscodeStorage,
  processVideoTranscodeJob,
} from './media/video-transcode-processor.js';
import { createBulkImportStorage } from './catalog-import/bulk-import-storage.js';
import {
  SELLER_STATEMENTS_PATTERN,
  SELLER_STATEMENTS_QUEUE_NAME,
  SELLER_STATEMENTS_SCHEDULER_ID,
  runSellerStatements,
} from './statements/seller-statements.js';
import { processBulkImportJob } from './catalog-import/bulk-import-processor.js';
import { OutboxRelay, SEARCH_JOB_RETRY } from './outbox/outbox-relay.js';
import { createNoticeReader } from './orders/notice-reader.js';
import {
  ESCROW_RELEASE_QUEUE_NAME,
  ESCROW_RELEASE_SCHEDULER_ID,
  sweepEscrowRelease,
} from './orders/escrow-release-sweeper.js';
import {
  RESERVE_RELEASE_QUEUE_NAME,
  RESERVE_RELEASE_SCHEDULER_ID,
  sweepReserveRelease,
} from './payouts/reserve-release-sweeper.js';
import {
  PAYOUT_RUN_PATTERN,
  PAYOUT_RUN_QUEUE_NAME,
  PAYOUT_RUN_SCHEDULER_ID,
  payoutRunCatchup,
  runWeeklyPayouts,
} from './payouts/payout-run.js';
import {
  DISPUTE_SLA_QUEUE_NAME,
  DISPUTE_SLA_SCHEDULER_ID,
  sweepDisputeSla,
} from './orders/dispute-sla-sweeper.js';
import { buildOrderDispatchJobs, isOrderDispatchEvent } from './orders/order-dispatch.js';
import { buildBuyerDispatchJobs, isBuyerDispatchEvent } from './identity/buyer-dispatch.js';
import { buildWalletDispatchJobs, isWalletDispatchEvent } from './payments/wallet-dispatch.js';
import {
  buildSellerPayoutDispatchJobs,
  isSellerPayoutDispatchEvent,
} from './payouts/seller-payout-dispatch.js';
import { eraseOldAuditDetails } from './identity/audit-details-eraser.js';
import {
  BUYER_DELETION_QUEUE_NAME,
  BUYER_DELETION_SCHEDULER_ID,
  sweepBuyerDeletions,
} from './identity/buyer-deletion-sweeper.js';
import {
  SELLER_RATING_QUEUE_NAME,
  SELLER_RATING_SCHEDULER_ID,
  refreshSellerRatings,
} from './sellers/seller-rating-job.js';
import {
  SELLER_HEALTH_PATTERN,
  SELLER_HEALTH_QUEUE_NAME,
  SELLER_HEALTH_SCHEDULER_ID,
  refreshSellerHealth,
} from './sellers/seller-health-job.js';
import {
  SELLER_TRAFFIC_PATTERN,
  SELLER_TRAFFIC_QUEUE_NAME,
  SELLER_TRAFFIC_SCHEDULER_ID,
  refreshSellerTraffic,
} from './sellers/seller-traffic-job.js';
import {
  SELLER_DIGEST_PATTERN,
  SELLER_DIGEST_QUEUE_NAME,
  SELLER_DIGEST_SCHEDULER_ID,
  SELLER_DIGEST_TZ,
  sendSellerWeeklyDigests,
} from './sellers/seller-weekly-digest.js';
import { runSellerHealthLadder } from './sellers/seller-health-ladder.js';
import {
  buildSellerHealthDispatchJobs,
  isSellerHealthDispatchEvent,
} from './sellers/seller-health-dispatch.js';
import { recalculateBuybox } from './catalog-import/recalculate-buybox.js';
import { isOrderNoticeEvent, noticeLinks, orderNotices } from './orders/order-notices.js';
import { processDomainEventJob } from './outbox/domain-event-processor.js';
import { createLiveEventPublisher } from './outbox/live-event-publisher.js';
import {
  buildMessagingDispatchJobs,
  isMessagingDispatchEvent,
} from './outbox/messaging-dispatch.js';
import {
  MESSAGING_UNANSWERED_PATTERN,
  MESSAGING_UNANSWERED_QUEUE_NAME,
  MESSAGING_UNANSWERED_SCHEDULER_ID,
  runMessagingUnansweredReminders,
} from './messaging/unanswered.js';
import {
  MESSAGING_RETENTION_PATTERN,
  MESSAGING_RETENTION_QUEUE_NAME,
  MESSAGING_RETENTION_SCHEDULER_ID,
  runMessagingRetention,
  sweepUnsentMessageFiles,
} from './messaging/retention.js';
import {
  SALE_WINDOW_QUEUE_NAME,
  SALE_WINDOW_SCHEDULER_ID,
  sweepSaleWindows,
} from './catalog/sale-window-sweeper.js';
import {
  CART_PURGE_QUEUE_NAME,
  CART_PURGE_SCHEDULER_ID,
  sweepAbandonedGuestCarts,
} from './cart/cart-purge-sweeper.js';
import {
  CHECKOUT_HOLD_QUEUE_NAME,
  CHECKOUT_HOLD_SCHEDULER_ID,
  sweepCheckoutHolds,
} from './checkout/checkout-hold-sweeper.js';
import {
  PAYMENT_SETTLE_QUEUE_NAME,
  PAYMENT_SETTLE_SCHEDULER_ID,
} from './payments/payment-settle-sweeper.js';
import {
  STRIPE_CUSTOMER_CLEANUP_QUEUE_NAME,
  STRIPE_CUSTOMER_CLEANUP_SCHEDULER_ID,
  sweepStripeCustomerCleanup,
} from './payments/stripe-customer-cleanup.js';
import { processStripeEventJob } from './payments/stripe-events-processor.js';
import {
  DOCUMENT_ISSUE_QUEUE_NAME,
  DOCUMENT_ISSUE_SWEEP_MS,
  DOCUMENT_ISSUE_SWEEP_QUEUE_NAME,
  DOCUMENT_ISSUE_SWEEP_SCHEDULER_ID,
  processDocumentIssueJob,
  sweepDocumentIssues,
  type DocumentIssueJob,
} from './payments/document-issue-sweeper.js';
import {
  processTaxRecordJob,
  sweepTaxRecords,
  TAX_RECORD_QUEUE_NAME,
  TAX_RECORD_SWEEP_MS,
  TAX_RECORD_SWEEP_QUEUE_NAME,
  TAX_RECORD_SWEEP_SCHEDULER_ID,
  type TaxRecordJob,
} from './payments/tax-record-sweeper.js';
import {
  STRIPE_EVENTS_REDRIVE_QUEUE_NAME,
  STRIPE_EVENTS_REDRIVE_SCHEDULER_ID,
  sweepStripeEventsRedrive,
} from './payments/stripe-events-redrive.js';
import {
  runStripeReconcileCatchup,
  STRIPE_RECONCILE_QUEUE_NAME,
  STRIPE_RECONCILE_SCHEDULER_ID,
} from './payments/stripe-reconcile.js';
import {
  RETURN_SWEEPER_QUEUE_NAME,
  RETURN_SWEEPER_SCHEDULER_ID,
  sweepReturns,
} from './orders/return-sweeper.js';
import {
  ORDER_DEADLINE_QUEUE_NAME,
  ORDER_DEADLINE_SCHEDULER_ID,
  ORDER_OVERDUE_QUEUE_NAME,
  ORDER_OVERDUE_SCHEDULER_ID,
  parseStartAt,
  sendOverdueDailyMail,
  sweepOrderDeadlines,
} from './orders/order-deadline-sweeper.js';
import { deleteOldCardTries } from './fraud/card-try-cleanup.js';
import { sweepOrderHolds } from './orders/order-hold-sweeper.js';
import { processNotificationDispatchJob } from './notifications/notification-dispatch-processor.js';
import { SandboxSmsProvider } from './notifications/sms-provider.js';
import {
  POINTS_EXPIRY_QUEUE_NAME,
  POINTS_EXPIRY_SCHEDULER_ID,
  sweepPointsExpiry,
} from './promotions/points-expiry-sweeper.js';
import {
  CAMPAIGN_SWEEP_QUEUE_NAME,
  CAMPAIGN_SWEEP_SCHEDULER_ID,
  CAMPAIGN_BELL_PATTERN,
  CAMPAIGN_BELL_QUEUE_NAME,
  CAMPAIGN_BELL_SCHEDULER_ID,
  alertCampaignBudgets,
  alertWaitingApplications,
  sendCampaignReminders,
  sweepCampaigns,
} from './promotions/campaign-sweeper.js';
import { nextCampaignTime, nextSaleTime, sweepAgainAt } from './promotions/exact-sweep.js';
import { createCampaignPriceRefresh } from './promotions/campaign-price-refresh.js';
import {
  buildCampaignDispatchJobs,
  isCampaignDispatchEvent,
} from './promotions/campaign-dispatch.js';
import { buildProposalDispatchJobs, isProposalDispatchEvent } from './catalog/proposal-dispatch.js';
import { buildQuestionDispatchJobs, isQuestionDispatchEvent } from './reviews/question-dispatch.js';
import { buildDigitalDispatchJobs, isDigitalDispatchEvent } from './digital/digital-dispatch.js';
import { createClamdScanner } from './digital/clamd.js';
import {
  DIGITAL_CHARGE_QUEUE_NAME,
  DIGITAL_CHARGE_SCHEDULER_ID,
  sweepDigitalCharges,
} from './digital/digital-charge-sweeper.js';
import {
  DIGITAL_ACCESS_QUEUE_NAME,
  DIGITAL_ACCESS_SCHEDULER_ID,
  sweepDigitalAccess,
} from './digital/digital-access-sweeper.js';
import { createDigitalFileOpener, createDigitalFileRemover } from './digital/digital-storage.js';
import {
  DIGITAL_SCAN_QUEUE_NAME,
  DIGITAL_SCAN_SCHEDULER_ID,
  sweepDigitalFileScans,
} from './digital/file-scan-sweeper.js';
import {
  REPORT_ROLLUP_INTERVAL_MS,
  REPORT_ROLLUP_QUEUE_NAME,
  REPORT_ROLLUP_SCHEDULER_ID,
  runReportRollup,
} from './reports/report-rollup.js';
import {
  MESSAGING_REPLY_STATS_PATTERN,
  MESSAGING_REPLY_STATS_QUEUE_NAME,
  MESSAGING_REPLY_STATS_SCHEDULER_ID,
  runMessagingReplyStats,
} from './messaging/reply-stats.js';
import {
  RECO_RETENTION_QUEUE_NAME,
  RECO_RETENTION_SCHEDULER_ID,
  runRecoRetention,
} from './reco/reco-retention.js';
import {
  RECO_HOURLY_PATTERN,
  RECO_HOURLY_QUEUE_NAME,
  RECO_HOURLY_SCHEDULER_ID,
  runRecoHourly,
} from './reco/reco-lists.js';
import {
  RECO_NIGHTLY_PATTERN,
  RECO_NIGHTLY_QUEUE_NAME,
  RECO_NIGHTLY_SCHEDULER_ID,
  runRecoNightly,
} from './reco/reco-pairs.js';
import { recordRecoJobRun } from './reco/reco-job-run.js';
import {
  CARRIER_LABEL_DAILY_QUEUE_NAME,
  CARRIER_LABEL_DAILY_SCHEDULER_ID,
  CARRIER_LABEL_QUEUE_NAME,
  CARRIER_LABEL_SCHEDULER_ID,
  sweepCarrierLabels,
  sweepCarrierLabelsDaily,
} from './shipping/carrier-label-sweeper.js';
import { processCarrierTrackingJob } from './shipping/carrier-tracking-processor.js';
import { ScheduleKeeper } from './schedule-keeper.js';

/**
 * Background job processors (BullMQ) — payouts, emails, exports, reindex,
 * report rollups, retention sweeps land here as features need them. See
 * plan/17 section 5, plan/30 section 3, plan/31-background-jobs-and-queues.md.
 *
 * `apps/api` enqueues, this process consumes — split by role, not a staged
 * extraction (plan/31 section 3).
 */
const log = createLogger({ service: 'workers' });

function main(): void {
  const env = loadWorkersEnv();

  // A Worker's connection must set `maxRetriesPerRequest: null` for BullMQ's
  // blocking commands — a dedicated connection, not shared with anything else.
  const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const schedules = new ScheduleKeeper(log);
  const transporter = createMailTransport(env);

  const prisma = getPrismaClient(DB_POOL_SIZE.workers);
  const renderEmail = createEmailRenderer({ prisma, env, logger: log });

  const mailWorker = new Worker(
    QueueName.MAIL,
    processMailJob(transporter, env, renderEmail, log),
    { connection, concurrency: 5 },
  );
  mailWorker.on('completed', (job) => log.info({ jobId: job.id }, 'mail job sent'));
  mailWorker.on('failed', (job, err) => logSendFailure(log, QueueName.MAIL, job, err));

  const storageCleaner = createStorageCleaner(env);

  const mediaCleanupWorker = new Worker(
    QueueName.MEDIA_CLEANUP,
    processMediaCleanupJob(storageCleaner, prisma),
    {
      connection,
      concurrency: 1,
    },
  );
  mediaCleanupWorker.on('completed', (job, result) =>
    log.info({ jobId: job.id, result }, 'media cleanup job completed'),
  );
  mediaCleanupWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'media cleanup job failed'),
  );

  const storageValidator = createStorageValidator(env);
  const mediaValidationWorker = new Worker(
    QueueName.MEDIA_VALIDATION,
    processMediaValidationJob(storageValidator, prisma),
    {
      connection,
      concurrency: 5,
    },
  );
  mediaValidationWorker.on('completed', (job, result) =>
    log.info({ jobId: job.id, result }, 'media validation job completed'),
  );
  mediaValidationWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'media validation job failed'),
  );

  const searchIndexQueue = new Queue<SearchIndexJob>(QueueName.SEARCH_INDEX, {
    connection,
  });

  const imageVariantStorage = createImageVariantStorage(env);
  const refreshProductSearch = (productId: string) =>
    searchIndexQueue.add(
      'upsert',
      { action: 'upsert', productId, sourceEvent: 'media.checked' },
      { ...SEARCH_JOB_RETRY, removeOnComplete: true, removeOnFail: { count: 1000 } },
    );
  // RV-146: repairs once a night what search missed, for example during a long outage.
  schedules.keep(
    searchIndexQueue,
    'search-reindex-nightly',
    { pattern: '30 3 * * *', tz: 'UTC' },
    {
      name: 'reindex_all',
      data: { action: 'reindex_all', sourceEvent: 'nightly' },
      opts: { ...SEARCH_JOB_RETRY, removeOnComplete: { count: 30 }, removeOnFail: { count: 30 } },
    },
  );
  const imageBackground = env.BACKGROUND_MODEL_PATH
    ? startImageBackground({
        connection,
        prisma,
        storage: imageVariantStorage,
        publicBaseUrl: env.STORAGE_PUBLIC_BASE_URL,
        refreshSearch: refreshProductSearch,
        modelPath: env.BACKGROUND_MODEL_PATH,
        threads: env.BACKGROUND_MODEL_THREADS,
      })
    : null;
  const imageVariantWorker = new Worker(
    QueueName.IMAGE_VARIANTS,
    processImageVariantJob(
      imageVariantStorage,
      prisma,
      env.STORAGE_PUBLIC_BASE_URL,
      refreshProductSearch,
      imageBackground?.queue,
    ),
    {
      connection,
      concurrency: 5,
    },
  );
  imageVariantWorker.on('completed', (job, result) =>
    log.info({ jobId: job.id, result }, 'image variant job completed'),
  );
  imageVariantWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'image variant job failed'),
  );

  const videoTranscodeQueue = new Queue<VideoTranscodeJob>(QueueName.VIDEO_TRANSCODE, {
    connection,
  });
  const enqueueVideoTranscode = async (job: VideoTranscodeJob) => {
    await videoTranscodeQueue.add('transcode-video', job, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
    });
  };

  const videoModerationQueue = new Queue<VideoModerationJob>(QueueName.VIDEO_MODERATION, {
    connection,
  });
  const enqueueVideoFollowUp = async (job: VideoModerationJob, delayMs: number) => {
    await videoModerationQueue.add('moderate-video', job, { delay: delayMs });
  };

  const videoModerationWorker = new Worker(
    QueueName.VIDEO_MODERATION,
    processVideoModerationJob(
      storageValidator,
      prisma,
      env,
      enqueueVideoFollowUp,
      enqueueVideoTranscode,
    ),
    {
      connection,
      concurrency: 5,
    },
  );
  videoModerationWorker.on('completed', (job, result) =>
    log.info({ jobId: job.id, result }, 'video moderation job completed'),
  );
  videoModerationWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'video moderation job failed'),
  );

  const videoTranscodeStorage = createVideoTranscodeStorage(env);
  const videoTranscodeWorker = new Worker(
    QueueName.VIDEO_TRANSCODE,
    processVideoTranscodeJob(videoTranscodeStorage, prisma),
    {
      connection,
      concurrency: 2,
    },
  );
  videoTranscodeWorker.on('completed', (job, result) =>
    log.info({ jobId: job.id, result }, 'video transcode job completed'),
  );
  videoTranscodeWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'video transcode job failed'),
  );

  const domainEventsQueue = new Queue<DomainEventJob>(QueueName.DOMAIN_EVENTS, {
    connection,
  });

  const mailQueue = new Queue<MailSendJob>(QueueName.MAIL, {
    connection,
    defaultJobOptions: SEND_JOB_DEFAULTS,
  });
  const notificationDispatchQueue = new Queue<NotificationDispatchJob>(
    QueueName.NOTIFICATION_DISPATCH,
    { connection, defaultJobOptions: SEND_JOB_DEFAULTS },
  );

  const noticeReader = createNoticeReader(prisma);
  const links = noticeLinks(env);
  const pubRedis = new Redis(env.REDIS_URL);
  const liveEventPublisher = createLiveEventPublisher(prisma, pubRedis, log);
  const domainEventWorker = new Worker(
    QueueName.DOMAIN_EVENTS,
    processDomainEventJob(
      prisma,
      log,
      mailQueue,
      {
        // Staff-only mails (order:manage card declined, hold expiring) remain direct;
        // buyer and seller notifications go through QueueName.NOTIFICATION_DISPATCH.
        handles: isOrderNoticeEvent,
        of: async (job) =>
          (await orderNotices(job, noticeReader, links)).filter((n) => n.key.includes('_admin_')),
      },
      {
        handles: (eventType) =>
          isOrderDispatchEvent(eventType) ||
          isBuyerDispatchEvent(eventType) ||
          isSellerPayoutDispatchEvent(eventType) ||
          isSellerHealthDispatchEvent(eventType) ||
          isWalletDispatchEvent(eventType) ||
          isMessagingDispatchEvent(eventType) ||
          isCampaignDispatchEvent(eventType) ||
          isDigitalDispatchEvent(eventType) ||
          isQuestionDispatchEvent(eventType) ||
          isProposalDispatchEvent(eventType),
        build: async (job) =>
          isDigitalDispatchEvent(job.eventType)
            ? buildDigitalDispatchJobs(job, {
                sellerWebUrl: env.SELLER_WEB_URL,
                appWebUrl: env.APP_WEB_URL,
              })
            : isProposalDispatchEvent(job.eventType)
              ? buildProposalDispatchJobs(job, prisma)
              : isQuestionDispatchEvent(job.eventType)
                ? buildQuestionDispatchJobs(job, prisma)
                : isMessagingDispatchEvent(job.eventType)
                  ? buildMessagingDispatchJobs(job, prisma)
                  : isCampaignDispatchEvent(job.eventType)
                    ? buildCampaignDispatchJobs(job)
                    : isWalletDispatchEvent(job.eventType)
                      ? buildWalletDispatchJobs(job, {
                          wallet: `${env.APP_WEB_URL}/en/account/wallet`,
                        })
                      : isSellerPayoutDispatchEvent(job.eventType)
                        ? buildSellerPayoutDispatchJobs(job, { sellerWebUrl: env.SELLER_WEB_URL })
                        : isSellerHealthDispatchEvent(job.eventType)
                          ? buildSellerHealthDispatchJobs(job, { sellerWebUrl: env.SELLER_WEB_URL })
                          : isBuyerDispatchEvent(job.eventType)
                            ? buildBuyerDispatchJobs(job, { signIn: `${env.APP_WEB_URL}/en/login` })
                            : buildOrderDispatchJobs(job, noticeReader, links),
      },
      liveEventPublisher,
      notificationDispatchQueue,
      createCampaignPriceRefresh(prisma, searchIndexQueue),
      (job) => clearOutboxReceipt(prisma, job.sourceSchema, job.id, 'queued_at'),
    ),
    {
      connection,
      concurrency: 5,
    },
  );
  domainEventWorker.on('completed', (job, result) =>
    log.info({ jobId: job.id, result }, 'domain event job completed'),
  );
  domainEventWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'domain event job failed'),
  );

  const bulkImportStorage = createBulkImportStorage(env);
  const bulkImportWorker = new Worker(
    QueueName.BULK_IMPORT,
    processBulkImportJob(prisma, bulkImportStorage),
    {
      connection,
      concurrency: 2,
    },
  );
  bulkImportWorker.on('completed', (job) =>
    log.info({ jobId: job.id }, 'bulk import job completed'),
  );
  bulkImportWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'bulk import job failed'),
  );

  const outboxRelay = new OutboxRelay(prisma, domainEventsQueue, log, {
    enabled: env.OUTBOX_RELAY_ENABLED,
    pollIntervalMs: env.OUTBOX_RELAY_POLL_INTERVAL_MS,
    batchSize: env.OUTBOX_RELAY_BATCH_SIZE,
    startAt: env.OUTBOX_START_AT,
    searchIndexQueue,
  });
  outboxRelay.start();

  const saleWindowSweepQueue = new Queue(SALE_WINDOW_QUEUE_NAME, { connection });
  const saleWindowSweepWorker = new Worker(
    SALE_WINDOW_QUEUE_NAME,
    async () => {
      await sweepSaleWindows({
        prisma,
        redis: connection,
        searchIndexQueue,
        env,
        logger: log,
      });
      await sweepAgainAt(saleWindowSweepQueue, await nextSaleTime(prisma));
    },
    {
      connection,
      concurrency: 1,
    },
  );
  saleWindowSweepWorker.on('completed', () => log.info('sale window sweep worker completed'));
  saleWindowSweepWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'sale window sweep worker failed'),
  );

  schedules.keep(
    saleWindowSweepQueue,
    SALE_WINDOW_SCHEDULER_ID,
    { every: env.SALE_WINDOW_SWEEP_MS },
    {
      name: 'sweep',
      opts: {
        removeOnComplete: { count: 50 },
        removeOnFail: { count: 200 },
      },
    },
  );

  const cartPurgeQueue = new Queue(CART_PURGE_QUEUE_NAME, { connection });
  const cartPurgeWorker = new Worker(
    CART_PURGE_QUEUE_NAME,
    async () => {
      await sweepAbandonedGuestCarts({
        prisma,
        retentionDays: 30,
        logger: log,
      });
    },
    {
      connection,
      concurrency: 1,
    },
  );
  cartPurgeWorker.on('completed', () => log.info('cart purge sweeper worker completed'));
  cartPurgeWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'cart purge sweeper worker failed'),
  );

  schedules.keep(
    cartPurgeQueue,
    CART_PURGE_SCHEDULER_ID,
    { pattern: '0 3 * * *' },
    {
      name: 'sweep',
      opts: {
        removeOnComplete: { count: 50 },
        removeOnFail: { count: 200 },
      },
    },
  );

  const paymentRegistry = createPaymentProvider(env.PAYMENT_PROVIDER, {
    ...(env.STRIPE_SECRET_KEY ? { stripeSecretKey: env.STRIPE_SECRET_KEY } : {}),
    nodeEnv: env.NODE_ENV,
  });
  const paymentProvider = paymentRegistry.defaultProvider();

  const checkoutHoldSweepQueue = new Queue(CHECKOUT_HOLD_QUEUE_NAME, { connection });
  const checkoutHoldSweepWorker = new Worker(
    CHECKOUT_HOLD_QUEUE_NAME,
    async () => {
      await sweepCheckoutHolds({
        prisma,
        paymentProviders: paymentRegistry,
        logger: log,
      });
    },
    {
      connection,
      concurrency: 1,
    },
  );
  checkoutHoldSweepWorker.on('completed', () => log.info('checkout hold sweeper worker completed'));
  checkoutHoldSweepWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'checkout hold sweeper worker failed'),
  );

  schedules.keep(
    checkoutHoldSweepQueue,
    CHECKOUT_HOLD_SCHEDULER_ID,
    { every: 60_000 },
    {
      name: 'sweep',
      opts: {
        removeOnComplete: { count: 50 },
        removeOnFail: { count: 200 },
      },
    },
  );

  // plan/51 DG-P6: virus check of waiting digital files, every minute.
  const digitalScanner = env.CLAMD_HOST
    ? createClamdScanner({
        host: env.CLAMD_HOST,
        port: env.CLAMD_PORT,
        timeoutMs: env.CLAMD_TIMEOUT_MS,
      })
    : null;
  if (!digitalScanner) log.warn('CLAMD_HOST unset: digital files stay waiting for the virus check');
  const openDigitalFile = createDigitalFileOpener(env);
  const digitalScanQueue = new Queue(DIGITAL_SCAN_QUEUE_NAME, { connection });
  const digitalScanWorker = new Worker(
    DIGITAL_SCAN_QUEUE_NAME,
    async () =>
      sweepDigitalFileScans({
        prisma,
        scanner: digitalScanner,
        openFile: openDigitalFile,
        logger: log,
      }),
    { connection, concurrency: 1 },
  );
  digitalScanWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'digital file scan failed'),
  );
  schedules.keep(
    digitalScanQueue,
    DIGITAL_SCAN_SCHEDULER_ID,
    { every: 60_000 },
    { name: 'scan', opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } } },
  );

  // plan/51 DG-T10, DG-T12: digital parts left uncharged or declined, every minute.
  const digitalChargeQueue = new Queue(DIGITAL_CHARGE_QUEUE_NAME, { connection });
  const digitalChargeWorker = new Worker(
    DIGITAL_CHARGE_QUEUE_NAME,
    async () =>
      sweepDigitalCharges({
        prisma,
        provider: paymentProvider,
        providers: paymentRegistry,
        logger: log,
      }),
    { connection, concurrency: 1 },
  );
  digitalChargeWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'digital charge sweep failed'),
  );
  schedules.keep(
    digitalChargeQueue,
    DIGITAL_CHARGE_SCHEDULER_ID,
    { every: 60_000 },
    { name: 'sweep', opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } } },
  );

  // plan/51 DG-T20: end file access, reminders, low keys and file cleanup, every hour.
  const digitalAccessQueue = new Queue(DIGITAL_ACCESS_QUEUE_NAME, { connection });
  const removeDigitalFile = createDigitalFileRemover(env);
  const digitalAccessWorker = new Worker(
    DIGITAL_ACCESS_QUEUE_NAME,
    async () => sweepDigitalAccess({ prisma, removeFile: removeDigitalFile, logger: log }),
    { connection, concurrency: 1 },
  );
  digitalAccessWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'digital access sweep failed'),
  );
  schedules.keep(
    digitalAccessQueue,
    DIGITAL_ACCESS_SCHEDULER_ID,
    { every: 3_600_000 },
    { name: 'sweep', opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } } },
  );

  const paymentSettleQueue = new Queue(PAYMENT_SETTLE_QUEUE_NAME, { connection });
  const paymentSettleWorker = new Worker(
    PAYMENT_SETTLE_QUEUE_NAME,
    async () => {
      const result = await settlePending({
        prisma,
        provider: paymentProvider,
        providers: paymentRegistry,
        logger: log,
      });
      if (result.settled > 0 || result.stillPending > 0) {
        log.info({ ...result }, 'payment settle sweeper finished a run');
      }
    },
    {
      connection,
      concurrency: 1,
    },
  );
  paymentSettleWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'payment settle sweeper worker failed'),
  );

  schedules.keep(
    paymentSettleQueue,
    PAYMENT_SETTLE_SCHEDULER_ID,
    { every: 60_000 },
    {
      name: 'sweep',
      opts: {
        removeOnComplete: { count: 50 },
        removeOnFail: { count: 200 },
      },
    },
  );

  // plan/50 SH4a: carrier labels. Registered also with CARRIER_PROVIDER=none, so labels that wait
  // for a carrier show up in the log; a bad setup already stopped the boot in loadWorkersEnv.
  const carrierConfig = carrierConfigFromEnv(process.env);
  const labelFiles = createBulkImportStorage(env);
  const labelCtx = {
    prisma,
    provider: paymentProvider,
    providers: paymentRegistry,
    logger: log,
    carrier: createCarrierProvider(carrierConfig),
    sender: carrierConfig.provider === 'none' ? null : carrierConfig.sender,
    files: {
      async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
        if (!(await labelFiles.saveFile(key, Buffer.from(bytes), contentType))) {
          throw new Error('label file not saved');
        }
      },
      async remove(key: string): Promise<void> {
        await storageCleaner.deleteFile(key);
      },
    },
  };
  const carrierLabelQueue = new Queue(CARRIER_LABEL_QUEUE_NAME, { connection });
  const carrierLabelWorker = new Worker(
    CARRIER_LABEL_QUEUE_NAME,
    async () => {
      await sweepCarrierLabels(labelCtx);
    },
    { connection, concurrency: 1 },
  );
  carrierLabelWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'carrier label sweeper worker failed'),
  );
  schedules.keep(
    carrierLabelQueue,
    CARRIER_LABEL_SCHEDULER_ID,
    { every: 60_000 },
    {
      name: 'sweep',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );
  const carrierTrackingQueue = new Queue<CarrierTrackingJob>(QueueName.CARRIER_TRACKING, {
    connection,
  });
  const carrierTrackingWorker = new Worker<CarrierTrackingJob>(
    QueueName.CARRIER_TRACKING,
    async (job) => {
      await processCarrierTrackingJob(labelCtx, job.data);
    },
    { connection, concurrency: 2 },
  );
  carrierTrackingWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'carrier tracking worker failed'),
  );
  const enqueueCarrierTracking = async (job: CarrierTrackingJob) => {
    const existing = await carrierTrackingQueue.getJob(job.eventRef).catch(() => undefined);
    if (existing && (await existing.isFailed().catch(() => false))) {
      await existing.remove().catch(() => {});
    }
    return carrierTrackingQueue.add('process', job, {
      jobId: job.eventRef,
      attempts: 5,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 5000 },
    });
  };

  const carrierLabelDailyQueue = new Queue(CARRIER_LABEL_DAILY_QUEUE_NAME, { connection });
  const carrierLabelDailyWorker = new Worker(
    CARRIER_LABEL_DAILY_QUEUE_NAME,
    async () => {
      await sweepCarrierLabelsDaily(labelCtx, new Date(), enqueueCarrierTracking);
    },
    { connection, concurrency: 1 },
  );
  carrierLabelDailyWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'carrier label daily worker failed'),
  );
  schedules.keep(
    carrierLabelDailyQueue,
    CARRIER_LABEL_DAILY_SCHEDULER_ID,
    { pattern: '40 3 * * *', tz: 'UTC' },
    {
      name: 'sweep',
      opts: { removeOnComplete: { count: 30 }, removeOnFail: { count: 100 } },
    },
  );

  // plan/52 RC-T19: raw views, searches and rail events older than 180 days, daily.
  const recoRetentionQueue = new Queue(RECO_RETENTION_QUEUE_NAME, { connection });
  const recoRetentionWorker = new Worker(
    RECO_RETENTION_QUEUE_NAME,
    async () => {
      const result = await runRecoRetention(prisma, new Date());
      log.info({ ...result }, 'reco retention done');
    },
    { connection, concurrency: 1 },
  );
  recoRetentionWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'reco retention worker failed'),
  );
  schedules.keep(
    recoRetentionQueue,
    RECO_RETENTION_SCHEDULER_ID,
    { pattern: '50 3 * * *', tz: 'UTC' },
    {
      name: 'sweep',
      opts: { removeOnComplete: { count: 30 }, removeOnFail: { count: 100 } },
    },
  );

  // plan/52 RC-T17: best-seller lists (trending, per category, per state, popular now), hourly.
  const recoHourlyQueue = new Queue(RECO_HOURLY_QUEUE_NAME, { connection });
  const recoHourlyWorker = new Worker(
    RECO_HOURLY_QUEUE_NAME,
    async (job: Job) => {
      const startedAt = new Date();
      const result = await runRecoHourly(prisma, startedAt);
      await connection.incr(RECO_CACHE_VERSION_KEY);
      const correlationId = `reco-hourly:${job.id}`;
      const empty = await recordRecoJobRun(prisma, {
        job: 'hourly',
        startedAt,
        finishedAt: new Date(),
        written: result.written,
        failed: [],
        correlationId,
      });
      log.info({ correlationId, ...result, empty }, 'reco hourly lists done');
    },
    { connection, concurrency: 1 },
  );
  recoHourlyWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'reco hourly worker failed'),
  );
  schedules.keep(
    recoHourlyQueue,
    RECO_HOURLY_SCHEDULER_ID,
    { pattern: RECO_HOURLY_PATTERN, tz: 'UTC' },
    {
      name: 'lists',
      opts: { removeOnComplete: { count: 30 }, removeOnFail: { count: 100 } },
    },
  );

  // plan/52 RC-T18: product pairs, search term products and similar products, nightly.
  const recoNightlyQueue = new Queue(RECO_NIGHTLY_QUEUE_NAME, { connection });
  const recoNightlyWorker = new Worker(
    RECO_NIGHTLY_QUEUE_NAME,
    async (job: Job) => {
      const startedAt = new Date();
      const result = await runRecoNightly(prisma, startedAt);
      await connection.incr(RECO_CACHE_VERSION_KEY);
      const correlationId = `reco-nightly:${job.id}`;
      const empty = await recordRecoJobRun(prisma, {
        job: 'nightly',
        startedAt,
        finishedAt: new Date(),
        written: result.written,
        failed: result.failed.map((f) => f.kind),
        correlationId,
      });
      if (empty.length > 0) log.warn({ correlationId, empty }, 'reco nightly kinds wrote nothing');
      for (const f of result.failed) {
        log.warn(
          { correlationId, kind: f.kind, err: f.error },
          'reco nightly kind failed, old rows kept',
        );
      }
      log.info(
        { correlationId, written: result.written, failed: result.failed.length, ms: result.ms },
        'reco nightly pairs done',
      );
    },
    { connection, concurrency: 1 },
  );
  recoNightlyWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'reco nightly worker failed'),
  );
  schedules.keep(
    recoNightlyQueue,
    RECO_NIGHTLY_SCHEDULER_ID,
    { pattern: RECO_NIGHTLY_PATTERN, tz: 'UTC' },
    {
      name: 'pairs',
      opts: { removeOnComplete: { count: 30 }, removeOnFail: { count: 100 } },
    },
  );

  const deadlineStartAt = parseStartAt(env.ORDER_DEADLINE_START_AT);
  const orderDeadlineQueue = new Queue(ORDER_DEADLINE_QUEUE_NAME, { connection });
  const orderDeadlineWorker = new Worker(
    ORDER_DEADLINE_QUEUE_NAME,
    async () => {
      // First: an order whose check ran out must not be cancelled as "card hold ran out".
      await sweepOrderHolds({
        prisma,
        provider: paymentProvider,
        providers: paymentRegistry,
        logger: log,
        now: new Date(),
      });
      await sweepOrderDeadlines({
        prisma,
        provider: paymentProvider,
        providers: paymentRegistry,
        logger: log,
        startAt: deadlineStartAt,
      });
      const tries = await deleteOldCardTries(prisma, new Date());
      if (tries > 0) log.info({ tries }, 'old card tries deleted');
    },
    { connection, concurrency: 1 },
  );
  orderDeadlineWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'order deadline sweeper worker failed'),
  );
  schedules.keep(
    orderDeadlineQueue,
    ORDER_DEADLINE_SCHEDULER_ID,
    { every: 3_600_000 },
    {
      name: 'sweep',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  const returnSweeperQueue = new Queue(RETURN_SWEEPER_QUEUE_NAME, { connection });
  const returnSweeperWorker = new Worker(
    RETURN_SWEEPER_QUEUE_NAME,
    async () => {
      await sweepReturns({
        prisma,
        logger: log,
        payments: { prisma, provider: paymentProvider, providers: paymentRegistry, logger: log },
      });
    },
    { connection, concurrency: 1 },
  );
  returnSweeperWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'return sweeper worker failed'),
  );
  schedules.keep(
    returnSweeperQueue,
    RETURN_SWEEPER_SCHEDULER_ID,
    { every: 900_000 },
    {
      name: 'sweep',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );
  log.info(
    { queue: RETURN_SWEEPER_QUEUE_NAME, schedulerId: RETURN_SWEEPER_SCHEDULER_ID },
    'registered return-sweeper scheduler',
  );

  const orderOverdueQueue = new Queue(ORDER_OVERDUE_QUEUE_NAME, { connection });
  const orderOverdueWorker = new Worker(
    ORDER_OVERDUE_QUEUE_NAME,
    async () => {
      await sendOverdueDailyMail({
        prisma,
        reader: noticeReader,
        mailQueue,
        links,
        logger: log,
        startAt: deadlineStartAt,
      });
    },
    { connection, concurrency: 1 },
  );
  orderOverdueWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'order overdue daily mail worker failed'),
  );
  schedules.keep(
    orderOverdueQueue,
    ORDER_OVERDUE_SCHEDULER_ID,
    { pattern: '0 9 * * *', tz: 'UTC' },
    {
      name: 'daily',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  const escrowReleaseQueue = new Queue(ESCROW_RELEASE_QUEUE_NAME, { connection });
  const escrowReleaseWorker = new Worker(
    ESCROW_RELEASE_QUEUE_NAME,
    async () => {
      await sweepEscrowRelease({
        prisma,
        redisPub: pubRedis,
        logger: log,
        startAt: deadlineStartAt,
      });
    },
    { connection, concurrency: 1 },
  );
  escrowReleaseWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'escrow release worker failed'),
  );
  schedules.keep(
    escrowReleaseQueue,
    ESCROW_RELEASE_SCHEDULER_ID,
    { pattern: '0 * * * *' },
    {
      name: 'sweep',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  const reserveReleaseQueue = new Queue(RESERVE_RELEASE_QUEUE_NAME, { connection });
  const reserveReleaseWorker = new Worker(
    RESERVE_RELEASE_QUEUE_NAME,
    async () => {
      await sweepReserveRelease({ prisma, logger: log });
    },
    { connection, concurrency: 1 },
  );
  reserveReleaseWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'reserve release worker failed'),
  );
  schedules.keep(
    reserveReleaseQueue,
    RESERVE_RELEASE_SCHEDULER_ID,
    { pattern: '15 * * * *' },
    {
      name: 'sweep',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  const disputeSlaQueue = new Queue(DISPUTE_SLA_QUEUE_NAME, { connection });
  const disputeSlaWorker = new Worker(
    DISPUTE_SLA_QUEUE_NAME,
    async () => {
      await sweepDisputeSla({
        prisma,
        payment: { prisma, provider: paymentProvider, providers: paymentRegistry, logger: log },
        logger: log,
      });
    },
    { connection, concurrency: 1 },
  );
  disputeSlaWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'dispute SLA worker failed'),
  );
  schedules.keep(
    disputeSlaQueue,
    DISPUTE_SLA_SCHEDULER_ID,
    { pattern: '0 * * * *' },
    {
      name: 'sweep',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/34 C6b EX1/EX2: nightly points expiry and the 14-day warning email.
  const pointsExpiryQueue = new Queue(POINTS_EXPIRY_QUEUE_NAME, { connection });
  const pointsExpiryWorker = new Worker(
    POINTS_EXPIRY_QUEUE_NAME,
    async () => {
      await sweepPointsExpiry({
        prisma,
        logger: log,
        pointsLink: `${env.APP_WEB_URL}/en/account/points`,
        dispatch: (job) =>
          notificationDispatchQueue.add('dispatch', job, {
            jobId: job.eventId.replace(/:/g, '_'),
            removeOnComplete: 500,
          }),
      });
    },
    { connection, concurrency: 1 },
  );
  pointsExpiryWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'points expiry worker failed'),
  );
  schedules.keep(
    pointsExpiryQueue,
    POINTS_EXPIRY_SCHEDULER_ID,
    { pattern: '15 0 * * *', tz: 'UTC' },
    {
      name: 'daily',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/44 SP-T16: delete Stripe Customers queued by buyer anonymize, every 15 min.
  const stripeCustomerCleanupQueue = new Queue(STRIPE_CUSTOMER_CLEANUP_QUEUE_NAME, { connection });
  const stripeCustomerCleanupWorker = new Worker(
    STRIPE_CUSTOMER_CLEANUP_QUEUE_NAME,
    async () => {
      await sweepStripeCustomerCleanup({
        prisma,
        paymentProviders: paymentRegistry,
        logger: log,
      });
    },
    { connection, concurrency: 1 },
  );
  stripeCustomerCleanupWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'stripe customer cleanup worker failed'),
  );
  schedules.keep(
    stripeCustomerCleanupQueue,
    STRIPE_CUSTOMER_CLEANUP_SCHEDULER_ID,
    { pattern: '*/15 * * * *' },
    {
      name: 'sweep',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/33 TX-T13 – TX-T15: record each parcel's tax in Stripe after payment, reverse it on
  // refunds and lost chargebacks. Only with a Stripe key; parcels without a calculation are skipped.
  const taxTransactions = env.STRIPE_SECRET_KEY
    ? createStripeClient(env.STRIPE_SECRET_KEY).tax?.transactions
    : undefined;
  const taxRecordQueue = taxTransactions
    ? new Queue<TaxRecordJob>(TAX_RECORD_QUEUE_NAME, { connection })
    : null;
  const taxRecordWorker = taxTransactions
    ? new Worker<TaxRecordJob>(
        TAX_RECORD_QUEUE_NAME,
        processTaxRecordJob({ prisma, transactions: taxTransactions, logger: log }),
        { connection, concurrency: 2 },
      )
    : null;
  taxRecordWorker?.on('failed', (job, err) =>
    log.warn(
      { jobId: job?.id, attempts: job?.attemptsMade, err: err.message },
      'tax record failed',
    ),
  );
  const taxRecordSweepQueue = taxRecordQueue
    ? new Queue(TAX_RECORD_SWEEP_QUEUE_NAME, { connection })
    : null;
  const taxRecordSweepWorker =
    taxRecordQueue && taxRecordSweepQueue
      ? new Worker(
          TAX_RECORD_SWEEP_QUEUE_NAME,
          async () => {
            await sweepTaxRecords({ prisma, queue: taxRecordQueue, logger: log });
          },
          { connection, concurrency: 1 },
        )
      : null;
  taxRecordSweepWorker?.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'tax record sweep failed'),
  );
  if (taxRecordSweepQueue)
    schedules.keep(
      taxRecordSweepQueue,
      TAX_RECORD_SWEEP_SCHEDULER_ID,
      { every: TAX_RECORD_SWEEP_MS },
      {
        name: 'sweep',
        opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
      },
    );

  // plan/46 INV-T7, INV-T8, INV-T9: issue invoices at paid moment and credit notes on succeeded refunds.
  const documentIssueQueue = new Queue<DocumentIssueJob>(DOCUMENT_ISSUE_QUEUE_NAME, { connection });
  const documentIssueWorker = new Worker<DocumentIssueJob>(
    DOCUMENT_ISSUE_QUEUE_NAME,
    processDocumentIssueJob({
      prisma,
      store: bulkImportStorage,
      renderPdf: (snapshot) => documentPdf(snapshot, documentMessages.en),
      platform: {
        legalName: env.PLATFORM_LEGAL_NAME,
        address: env.PLATFORM_LEGAL_ADDRESS,
      },
      logger: log,
    }),
    // plan/46 INV-T17: numbers follow paid / refund time for the backlog.
    { connection, concurrency: 1 },
  );
  documentIssueWorker.on('failed', (job, err) =>
    log.warn(
      { jobId: job?.id, attempts: job?.attemptsMade, err: err.message },
      'document issue failed',
    ),
  );
  const documentIssueSweepQueue = new Queue(DOCUMENT_ISSUE_SWEEP_QUEUE_NAME, { connection });
  const documentIssueSweepWorker = new Worker(
    DOCUMENT_ISSUE_SWEEP_QUEUE_NAME,
    async () => {
      await sweepDocumentIssues({ prisma, queue: documentIssueQueue, logger: log });
    },
    { connection, concurrency: 1 },
  );
  documentIssueSweepWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'document issue sweep failed'),
  );
  schedules.keep(
    documentIssueSweepQueue,
    DOCUMENT_ISSUE_SWEEP_SCHEDULER_ID,
    { every: DOCUMENT_ISSUE_SWEEP_MS },
    {
      name: 'sweep',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/44 SP-T21: consume Stripe webhook events enqueued by apps/api.
  const stripeEventsQueue = new Queue<StripeEventJob>(QueueName.STRIPE_EVENTS, { connection });
  const stripeEventsWorker = new Worker<StripeEventJob>(
    QueueName.STRIPE_EVENTS,
    processStripeEventJob({
      prisma,
      paymentProviders: paymentRegistry,
      pubRedis,
      logger: log,
      dispatch: (job) =>
        notificationDispatchQueue.add('dispatch', job, {
          jobId: job.eventId.replace(/:/g, '_'),
          removeOnComplete: 500,
        }),
      sellerWebUrl: env.SELLER_WEB_URL,
    }),
    { connection, concurrency: 1 },
  );
  stripeEventsWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'stripe events worker failed'),
  );

  // plan/44 S3-fix H2: redrive unprocessed provider_event rows older than 5 min.
  const stripeEventsRedriveQueue = new Queue(STRIPE_EVENTS_REDRIVE_QUEUE_NAME, { connection });
  const stripeEventsRedriveWorker = new Worker(
    STRIPE_EVENTS_REDRIVE_QUEUE_NAME,
    async () => {
      await sweepStripeEventsRedrive({
        prisma,
        stripeEventsQueue,
        logger: log,
      });
    },
    { connection, concurrency: 1 },
  );
  stripeEventsRedriveWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'stripe events redrive worker failed'),
  );
  schedules.keep(
    stripeEventsRedriveQueue,
    STRIPE_EVENTS_REDRIVE_SCHEDULER_ID,
    { pattern: '*/5 * * * *' },
    {
      name: 'redrive',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/44 SP-T31, S5: nightly Stripe reconciliation (02:30 UTC), stripe provider only.
  const stripeReconcileQueue =
    env.PAYMENT_PROVIDER === 'stripe'
      ? new Queue(STRIPE_RECONCILE_QUEUE_NAME, { connection })
      : null;
  const stripeReconcileWorker =
    stripeReconcileQueue && paymentRegistry.stripe
      ? new Worker(
          STRIPE_RECONCILE_QUEUE_NAME,
          async () => {
            const stripeProvider = paymentRegistry.stripe;
            if (!(stripeProvider instanceof StripePaymentProvider)) return;
            await runStripeReconcileCatchup({
              prisma,
              stripeProvider,
              pubRedis,
              logger: log,
            });
          },
          { connection, concurrency: 1 },
        )
      : null;
  if (stripeReconcileWorker && stripeReconcileQueue) {
    stripeReconcileWorker.on('failed', (job, err) =>
      log.warn({ jobId: job?.id, err: err.message }, 'stripe reconcile worker failed'),
    );
    schedules.keep(
      stripeReconcileQueue,
      STRIPE_RECONCILE_SCHEDULER_ID,
      { pattern: '30 2 * * *', tz: 'UTC' },
      {
        name: 'reconcile',
        opts: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 30_000 },
          removeOnComplete: { count: 30 },
          removeOnFail: { count: 100 },
        },
      },
    );
    // S5-fix2 M2: catch up missed days once on worker start (when PAYMENT_PROVIDER=stripe).
    if (paymentRegistry.stripe instanceof StripePaymentProvider) {
      const startupProvider = paymentRegistry.stripe;
      void runStripeReconcileCatchup({
        prisma,
        stripeProvider: startupProvider,
        pubRedis,
        logger: log,
      }).catch((err: unknown) => {
        log.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'stripe reconcile startup catch-up failed',
        );
      });
    }
  }

  // plan/45 PO-T12: weekly seller payouts (Monday 03:00 UTC), stripe provider only.
  const payoutDispatch = (job: NotificationDispatchJob) =>
    notificationDispatchQueue.add('dispatch', job, {
      jobId: job.eventId.replace(/:/g, '_'),
      removeOnComplete: 500,
    });
  const payoutGateway =
    paymentRegistry.stripe instanceof StripePaymentProvider ? paymentRegistry.stripe : null;
  const payoutRunQueue =
    env.PAYMENT_PROVIDER === 'stripe' && payoutGateway
      ? new Queue(PAYOUT_RUN_QUEUE_NAME, { connection })
      : null;
  const payoutRunWorker =
    payoutRunQueue && payoutGateway
      ? new Worker(
          PAYOUT_RUN_QUEUE_NAME,
          async (job: Job<PayoutRunJob>) => {
            // Scheduler: no data (this week). Admin "Retry failed": the week + retryOnly (P3).
            const week = job.data?.week;
            await runWeeklyPayouts({
              prisma,
              gateway: payoutGateway,
              logger: log,
              pubRedis,
              dispatch: payoutDispatch,
              sellerWebUrl: env.SELLER_WEB_URL,
              ...(week && /^\d{4}-\d{2}-\d{2}$/.test(week)
                ? { week: new Date(`${week}T00:00:00Z`) }
                : {}),
              ...(job.data?.retryOnly ? { retryOnly: true } : {}),
            });
          },
          { connection, concurrency: 1 },
        )
      : null;
  if (payoutRunQueue && payoutRunWorker && payoutGateway) {
    payoutRunWorker.on('failed', (job, err) =>
      log.warn({ jobId: job?.id, err: err.message }, 'payout run worker failed'),
    );
    schedules.keep(
      payoutRunQueue,
      PAYOUT_RUN_SCHEDULER_ID,
      { pattern: PAYOUT_RUN_PATTERN, tz: 'UTC' },
      {
        name: 'run',
        opts: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 60_000 },
          removeOnComplete: { count: 30 },
          removeOnFail: { count: 100 },
        },
      },
    );
    void payoutRunCatchup({
      prisma,
      gateway: payoutGateway,
      logger: log,
      pubRedis,
      dispatch: payoutDispatch,
      sellerWebUrl: env.SELLER_WEB_URL,
    }).catch((err: unknown) => {
      log.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'payout run startup catch-up failed',
      );
    });
  }

  // plan/45 P5 (PO-T30): monthly seller statements for last month, 1st of the month 04:00 UTC.
  const statementsQueue = new Queue(SELLER_STATEMENTS_QUEUE_NAME, { connection });
  const statementsWorker = new Worker(
    SELLER_STATEMENTS_QUEUE_NAME,
    async () => {
      await runSellerStatements({
        prisma,
        store: bulkImportStorage,
        logger: log,
        monthStart: previousMonthStart(new Date()),
      });
    },
    { connection, concurrency: 1 },
  );
  statementsWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'seller statements worker failed'),
  );
  schedules.keep(
    statementsQueue,
    SELLER_STATEMENTS_SCHEDULER_ID,
    { pattern: SELLER_STATEMENTS_PATTERN, tz: 'UTC' },
    {
      name: 'monthly',
      opts: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 60_000 },
        removeOnComplete: { count: 24 },
        removeOnFail: { count: 50 },
      },
    },
  );

  // plan/43 BM3b: nightly self-serve deletion after the 7-day cool-off.
  const buyerDeletionQueue = new Queue(BUYER_DELETION_QUEUE_NAME, { connection });
  const buyerDeletionWorker = new Worker(
    BUYER_DELETION_QUEUE_NAME,
    async () => {
      const r = await sweepBuyerDeletions({
        prisma,
        storage: storageCleaner,
        logger: log,
        signInLink: `${env.APP_WEB_URL}/en/login`,
        dispatch: (job) =>
          notificationDispatchQueue.add('dispatch', job, {
            jobId: job.eventId.replace(/:/g, '_'),
            removeOnComplete: 500,
          }),
      });
      log.info(r, 'buyer deletion sweep done');
      // RV-31: personal details in the audit rows of buyers erased 12 months ago.
      log.info(await eraseOldAuditDetails({ prisma, logger: log }), 'audit details erased');
    },
    { connection, concurrency: 1 },
  );
  buyerDeletionWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'buyer deletion worker failed'),
  );
  schedules.keep(
    buyerDeletionQueue,
    BUYER_DELETION_SCHEDULER_ID,
    { pattern: '45 0 * * *', tz: 'UTC' },
    {
      name: 'daily',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/43 BM4: nightly seller rating refresh (the 12-month window moves).
  const sellerRatingQueue = new Queue(SELLER_RATING_QUEUE_NAME, { connection });
  const sellerRatingWorker = new Worker(
    SELLER_RATING_QUEUE_NAME,
    async () => {
      const r = await refreshSellerRatings({ prisma });
      log.info(r, 'seller rating refresh done');
    },
    { connection, concurrency: 1 },
  );
  sellerRatingWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'seller rating worker failed'),
  );
  schedules.keep(
    sellerRatingQueue,
    SELLER_RATING_SCHEDULER_ID,
    { pattern: '15 1 * * *', tz: 'UTC' },
    {
      name: 'daily',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/53 SD0: nightly seller account health (ODR, LSR, CR, VTR counts per seller).
  const sellerHealthQueue = new Queue(SELLER_HEALTH_QUEUE_NAME, { connection });
  const sellerHealthWorker = new Worker(
    SELLER_HEALTH_QUEUE_NAME,
    async () => {
      const now = new Date();
      const r = await refreshSellerHealth({ prisma, now });
      log.info(r, 'seller health refresh done');
      // plan/53 SD1: ladder steps on today's rows, then Buy Box for hidden or restored offers.
      const ladder = await runSellerHealthLadder({ prisma, now });
      for (const variantId of ladder.variantIds) await recalculateBuybox(prisma, variantId);
      log.info({ ...ladder, variantIds: ladder.variantIds.length }, 'seller health ladder done');
    },
    { connection, concurrency: 1 },
  );
  sellerHealthWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'seller health worker failed'),
  );
  schedules.keep(
    sellerHealthQueue,
    SELLER_HEALTH_SCHEDULER_ID,
    { pattern: SELLER_HEALTH_PATTERN, tz: 'UTC' },
    {
      name: 'daily',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/53 SD3: nightly seller traffic counts and top search terms.
  const sellerTrafficQueue = new Queue(SELLER_TRAFFIC_QUEUE_NAME, { connection });
  const sellerTrafficWorker = new Worker(
    SELLER_TRAFFIC_QUEUE_NAME,
    async () => {
      const r = await refreshSellerTraffic({ prisma });
      log.info(r, 'seller traffic refresh done');
    },
    { connection, concurrency: 1 },
  );
  sellerTrafficWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'seller traffic worker failed'),
  );
  schedules.keep(
    sellerTrafficQueue,
    SELLER_TRAFFIC_SCHEDULER_ID,
    { pattern: SELLER_TRAFFIC_PATTERN, tz: 'UTC' },
    {
      name: 'daily',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/53 SD4: Monday email to sellers with last week's sales, health and open tasks.
  const sellerDigestQueue = new Queue(SELLER_DIGEST_QUEUE_NAME, { connection });
  const sellerDigestWorker = new Worker(
    SELLER_DIGEST_QUEUE_NAME,
    async () => {
      const r = await sendSellerWeeklyDigests({
        prisma,
        sellerWebUrl: env.SELLER_WEB_URL,
        dispatch: (job) =>
          notificationDispatchQueue.add('dispatch', job, {
            jobId: job.eventId.replace(/:/g, '_'),
            removeOnComplete: 500,
          }),
      });
      log.info(r, 'seller weekly digest done');
    },
    { connection, concurrency: 1 },
  );
  sellerDigestWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'seller weekly digest worker failed'),
  );
  schedules.keep(
    sellerDigestQueue,
    SELLER_DIGEST_SCHEDULER_ID,
    { pattern: SELLER_DIGEST_PATTERN, tz: SELLER_DIGEST_TZ },
    {
      name: 'weekly',
      opts: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 60_000 },
        removeOnComplete: { count: 50 },
        removeOnFail: { count: 200 },
      },
    },
  );

  // plan/30 RP1: daily report rollups + backfill + ledger check (every 15 minutes).
  const reportRollupQueue = new Queue(REPORT_ROLLUP_QUEUE_NAME, { connection });
  const reportRollupWorker = new Worker(
    REPORT_ROLLUP_QUEUE_NAME,
    async () => {
      const summary = await runReportRollup(prisma);
      log.info(summary, 'report-rollup complete');
    },
    { connection, concurrency: 1 },
  );
  reportRollupWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'report-rollup worker failed'),
  );
  schedules.keep(
    reportRollupQueue,
    REPORT_ROLLUP_SCHEDULER_ID,
    { every: REPORT_ROLLUP_INTERVAL_MS },
    {
      name: 'sweep',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/48 MS2 (MS-T16): nightly seller reply-speed buckets.
  const messagingReplyStatsQueue = new Queue(MESSAGING_REPLY_STATS_QUEUE_NAME, { connection });
  const messagingReplyStatsWorker = new Worker(
    MESSAGING_REPLY_STATS_QUEUE_NAME,
    async () => {
      const summary = await runMessagingReplyStats(prisma);
      log.info(summary, 'messaging-reply-stats complete');
    },
    { connection, concurrency: 1 },
  );
  messagingReplyStatsWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'messaging-reply-stats worker failed'),
  );
  schedules.keep(
    messagingReplyStatsQueue,
    MESSAGING_REPLY_STATS_SCHEDULER_ID,
    { pattern: MESSAGING_REPLY_STATS_PATTERN },
    {
      name: 'nightly',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/49 CM-T10: campaign applications close, campaigns start and end.
  const campaignSweepQueue = new Queue(CAMPAIGN_SWEEP_QUEUE_NAME, { connection });
  const campaignSweepWorker = new Worker(
    CAMPAIGN_SWEEP_QUEUE_NAME,
    async () => {
      const summary = await sweepCampaigns({ prisma, logger: log });
      if (Object.values(summary).some((n) => n > 0)) log.info({ ...summary }, 'campaign sweep');
      const bells = await alertCampaignBudgets(prisma, pubRedis);
      if (bells.warned + bells.usedUp > 0) log.info(bells, 'campaign budget bells');
      try {
        const reminders = await sendCampaignReminders({ prisma, logger: log });
        if (reminders > 0) log.info({ reminders }, 'campaign reminders queued');
      } catch (err) {
        log.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'campaign reminder send failed',
        );
      }
      await sweepAgainAt(campaignSweepQueue, await nextCampaignTime(prisma));
    },
    { connection, concurrency: 1 },
  );
  campaignSweepWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'campaign sweep worker failed'),
  );
  schedules.keep(
    campaignSweepQueue,
    CAMPAIGN_SWEEP_SCHEDULER_ID,
    { pattern: '* * * * *' },
    {
      name: 'sweep',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/49 CM-T12: daily admin bell for campaign applications nobody decided yet.
  const campaignBellQueue = new Queue(CAMPAIGN_BELL_QUEUE_NAME, { connection });
  const campaignBellWorker = new Worker(
    CAMPAIGN_BELL_QUEUE_NAME,
    async () => {
      const summary = await alertWaitingApplications(prisma, pubRedis);
      log.info(summary, 'campaign applications bell complete');
    },
    { connection, concurrency: 1 },
  );
  campaignBellWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'campaign applications bell worker failed'),
  );
  schedules.keep(
    campaignBellQueue,
    CAMPAIGN_BELL_SCHEDULER_ID,
    { pattern: CAMPAIGN_BELL_PATTERN },
    {
      name: 'daily',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/48 MS3 (MS-D8, MS-T16): hourly 24 h unanswered buyer-message reminders.
  const messagingUnansweredQueue = new Queue(MESSAGING_UNANSWERED_QUEUE_NAME, { connection });
  const messagingUnansweredWorker = new Worker(
    MESSAGING_UNANSWERED_QUEUE_NAME,
    async () => {
      const summary = await runMessagingUnansweredReminders(prisma, notificationDispatchQueue);
      log.info(summary, 'messaging-unanswered complete');
    },
    { connection, concurrency: 1 },
  );
  messagingUnansweredWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'messaging-unanswered worker failed'),
  );
  schedules.keep(
    messagingUnansweredQueue,
    MESSAGING_UNANSWERED_SCHEDULER_ID,
    { pattern: MESSAGING_UNANSWERED_PATTERN },
    {
      name: 'hourly',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  // plan/48 MS4 (MS-D6, MS-P2, MS-T15): daily messaging retention sweeper.
  const messagingRetentionQueue = new Queue(MESSAGING_RETENTION_QUEUE_NAME, { connection });
  const messagingRetentionWorker = new Worker(
    MESSAGING_RETENTION_QUEUE_NAME,
    async () => {
      const summary = await runMessagingRetention(prisma, storageCleaner, {
        returnWindowDays: env.RETURN_WINDOW_DAYS,
        onError: (threadId, err) =>
          log.warn(
            { threadId, err: err instanceof Error ? err.message : String(err) },
            'messaging-retention: thread failed',
          ),
      });
      const files = await sweepUnsentMessageFiles(prisma, storageCleaner);
      log.info({ ...summary, ...files }, 'messaging-retention complete');
    },
    { connection, concurrency: 1 },
  );
  messagingRetentionWorker.on('failed', (job, err) =>
    log.warn({ jobId: job?.id, err: err.message }, 'messaging-retention worker failed'),
  );
  schedules.keep(
    messagingRetentionQueue,
    MESSAGING_RETENTION_SCHEDULER_ID,
    { pattern: MESSAGING_RETENTION_PATTERN },
    {
      name: 'daily',
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } },
    },
  );

  const smsProvider = new SandboxSmsProvider(log);
  const notificationDispatchWorker = new Worker(
    QueueName.NOTIFICATION_DISPATCH,
    processNotificationDispatchJob({
      prisma,
      transporter,
      mailFrom: env.MAIL_FROM,
      renderEmail,
      smsProvider,
      logger: log,
      redisPub: pubRedis,
      dispatchQueue: notificationDispatchQueue,
      storage: bulkImportStorage,
      ...(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
        ? {
            vapid: {
              publicKey: env.VAPID_PUBLIC_KEY,
              privateKey: env.VAPID_PRIVATE_KEY,
              subject: env.VAPID_SUBJECT,
            },
          }
        : {}),
    }),
    { connection, concurrency: 5 },
  );
  notificationDispatchWorker.on('failed', (job, err) =>
    logSendFailure(log, QueueName.NOTIFICATION_DISPATCH, job, err),
  );

  schedules.start();

  const shutdown = async () => {
    schedules.stop();
    log.info('shutting down workers process...');
    await outboxRelay.stop();
    await Promise.all([
      mailWorker.close(),
      notificationDispatchWorker.close(),
      mediaCleanupWorker.close(),
      mediaValidationWorker.close(),
      imageVariantWorker.close(),
      imageBackground?.close(),
      videoModerationWorker.close(),
      videoTranscodeWorker.close(),
      domainEventWorker.close(),
      bulkImportWorker.close(),
      saleWindowSweepWorker.close(),
      cartPurgeWorker.close(),
      checkoutHoldSweepWorker.close(),
      digitalScanWorker.close(),
      digitalChargeWorker.close(),
      digitalAccessWorker.close(),
      paymentSettleWorker.close(),
      carrierLabelWorker.close(),
      carrierLabelDailyWorker.close(),
      recoRetentionWorker.close(),
      recoHourlyWorker.close(),
      recoNightlyWorker.close(),
      carrierTrackingWorker.close(),
      carrierTrackingQueue.close(),
      orderDeadlineWorker.close(),
      returnSweeperWorker.close(),
      orderOverdueWorker.close(),
      escrowReleaseWorker.close(),
      reserveReleaseWorker.close(),
      payoutRunWorker?.close(),
      statementsWorker.close(),
      statementsQueue.close(),
      disputeSlaWorker.close(),
      pointsExpiryWorker.close(),
      pointsExpiryQueue.close(),
      stripeCustomerCleanupWorker.close(),
      stripeCustomerCleanupQueue.close(),
      taxRecordWorker?.close(),
      taxRecordQueue?.close(),
      taxRecordSweepWorker?.close(),
      taxRecordSweepQueue?.close(),
      documentIssueWorker.close(),
      documentIssueQueue.close(),
      documentIssueSweepWorker.close(),
      documentIssueSweepQueue.close(),
      stripeEventsWorker.close(),
      stripeEventsQueue.close(),
      stripeEventsRedriveWorker.close(),
      stripeEventsRedriveQueue.close(),
      buyerDeletionWorker.close(),
      buyerDeletionQueue.close(),
      sellerRatingWorker.close(),
      sellerRatingQueue.close(),
      sellerHealthWorker.close(),
      sellerHealthQueue.close(),
      sellerTrafficWorker.close(),
      sellerTrafficQueue.close(),
      sellerDigestWorker.close(),
      sellerDigestQueue.close(),
      reportRollupWorker.close(),
      reportRollupQueue.close(),
      messagingReplyStatsWorker.close(),
      messagingReplyStatsQueue.close(),
      campaignSweepWorker.close(),
      campaignSweepQueue.close(),
      campaignBellWorker.close(),
      campaignBellQueue.close(),
      messagingUnansweredWorker.close(),
      messagingUnansweredQueue.close(),
      messagingRetentionWorker.close(),
      messagingRetentionQueue.close(),
      videoTranscodeQueue.close(),
      videoModerationQueue.close(),
      domainEventsQueue.close(),
      searchIndexQueue.close(),
      saleWindowSweepQueue.close(),
      cartPurgeQueue.close(),
      checkoutHoldSweepQueue.close(),
      digitalScanQueue.close(),
      digitalChargeQueue.close(),
      digitalAccessQueue.close(),
      paymentSettleQueue.close(),
      carrierLabelQueue.close(),
      carrierLabelDailyQueue.close(),
      recoRetentionQueue.close(),
      recoHourlyQueue.close(),
      recoNightlyQueue.close(),
      orderDeadlineQueue.close(),
      returnSweeperQueue.close(),
      orderOverdueQueue.close(),
      escrowReleaseQueue.close(),
      reserveReleaseQueue.close(),
      payoutRunQueue?.close(),
      disputeSlaQueue.close(),
      mailQueue.close(),
    ]);
    await pubRedis.quit();
    await connection.quit();
    process.exit(0);
  };

  process.on('SIGTERM', () => {
    void shutdown();
  });
  process.on('SIGINT', () => {
    void shutdown();
  });

  log.info(
    'workers started — mail, media cleanup, media validation, image variants, video moderation, video transcode, and domain events queues active; outbox relay running',
  );
}

main();
