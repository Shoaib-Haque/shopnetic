import {
  Controller,
  HttpCode,
  Inject,
  Logger,
  Optional,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import {
  CARRIER_WEBHOOK_TOKEN_MIN_LEN,
  constantTimeEqualText,
  createCarrierProvider,
  recordTrackingEvents,
  verifyCarrierWebhookHmac,
  type CarrierConfig,
} from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { CARRIER_CONFIG } from '../payment/label-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CarrierTrackingQueueService } from '../queue/carrier-tracking-queue.service.js';

/**
 * Carrier tracking webhook receiver (plan/50 SH-T60).
 * No login; constant-time token check (404 when wrong/unset so route looks absent),
 * optional HMAC verification over rawBody (400 on bad signature), test-key guard,
 * idempotent storage in `shipping.tracking_event`, and BullMQ dispatch.
 * Token, body and places are NEVER logged.
 */
@Controller('shipping/v1/carrier')
export class CarrierWebhookController {
  private readonly logger = new Logger(CarrierWebhookController.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly trackingQueue?: CarrierTrackingQueueService,
    @Optional() @Inject(API_ENV) private readonly env?: ApiEnv,
    @Optional() @Inject(CARRIER_CONFIG) private readonly carrierConfig?: CarrierConfig,
  ) {}

  @Post('webhook/:token')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'carrier:webhook', limit: 120, windowSeconds: 60 })
  async handleWebhook(
    @Param('token') token: string,
    @Req() req: RawBodyRequest<Request>,
  ): Promise<{ received: true; duplicate?: true }> {
    const expectedToken = (this.env?.CARRIER_WEBHOOK_TOKEN ?? '').trim();
    if (
      expectedToken.length < CARRIER_WEBHOOK_TOKEN_MIN_LEN ||
      !constantTimeEqualText(token, expectedToken)
    ) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Not found' });
    }

    const provider = this.carrierConfig ? createCarrierProvider(this.carrierConfig) : null;
    if (!provider || this.carrierConfig?.provider === 'none') {
      throw new AppError('NOT_FOUND', 404, { detail: 'Not found' });
    }

    const rawBody = req.rawBody;
    if (!rawBody || !Buffer.isBuffer(rawBody)) {
      this.logger.warn('Carrier webhook missing raw request body');
      throw new AppError('VALIDATION_ERROR', 400, { detail: 'Missing raw webhook body' });
    }

    const hmacSecret = (this.env?.CARRIER_WEBHOOK_HMAC_SECRET ?? '').trim();
    if (hmacSecret.length > 0 && !verifyCarrierWebhookHmac(rawBody, req.headers, hmacSecret)) {
      this.logger.warn('Carrier webhook HMAC verification failed');
      throw new AppError('VALIDATION_ERROR', 400, { detail: 'Invalid webhook signature' });
    }

    const parsed = provider.parseTrackingEvent(rawBody.toString('utf8'), req.headers);
    if (parsed.status !== 'ok') {
      this.logger.warn('Carrier webhook payload validation failed');
      throw new AppError('VALIDATION_ERROR', 400, { detail: 'Invalid webhook payload' });
    }

    const isTestKey =
      this.carrierConfig?.provider === 'shippo'
        ? this.carrierConfig.apiKey.startsWith('shippo_test_')
        : true;
    if (isTestKey && !parsed.value.isTest) {
      this.logger.warn(
        { eventRef: parsed.value.eventRef, status: parsed.value.status },
        'Refusing live carrier webhook event under test key',
      );
      throw new AppError('VALIDATION_ERROR', 400, {
        detail: 'Live carrier events are not allowed in test mode',
      });
    }

    const [stored] = await recordTrackingEvents(this.prisma, {
      provider: provider.name,
      source: 'webhook',
      events: [parsed.value],
    });

    if (stored && (stored.isNew || stored.processedAt === null)) {
      if (!stored.isNew) {
        await this.trackingQueue?.removeFailed?.(stored.eventRef);
      }
      await this.trackingQueue?.enqueue({
        trackingEventId: stored.id,
        eventRef: stored.eventRef,
        labelId: stored.labelId,
      });
      this.logger.log(
        { eventRef: stored.eventRef, status: parsed.value.status, requeued: !stored.isNew },
        'Carrier tracking event queued',
      );
      return { received: true };
    }

    this.logger.log(
      { eventRef: parsed.value.eventRef, duplicate: true },
      'Duplicate carrier tracking event ignored',
    );
    return { received: true, duplicate: true };
  }
}
