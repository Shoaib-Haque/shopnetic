import { Controller, HttpCode, Inject, Logger, Optional, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import Stripe from 'stripe';
import { Prisma } from '@shopnetic/db';
import { AppError } from '../common/app-error.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StripeEventsQueueService } from '../queue/stripe-events-queue.service.js';

/**
 * Stripe webhook receiver (plan/44 SP-T20).
 * No AuthGuard and no @RateLimit; verifies signature with rawBody against platform or Connect
 * webhook secret, stores event in `payment.provider_event`, and enqueues `stripe-events`.
 */
@Controller('payments/v1/stripe')
export class StripeWebhookController {
  private readonly logger = new Logger(StripeWebhookController.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly stripeEventsQueue?: StripeEventsQueueService,
    @Optional() @Inject(API_ENV) private readonly env?: ApiEnv,
  ) {}

  @Post('webhook')
  @HttpCode(200)
  async handleWebhook(
    @Req() req: RawBodyRequest<Request>,
  ): Promise<{ received: true; duplicate?: true }> {
    const sigHeader = req.headers['stripe-signature'];
    const sig = typeof sigHeader === 'string' ? sigHeader : null;
    if (!sig) {
      this.logger.warn('Stripe webhook missing stripe-signature header');
      throw new AppError('VALIDATION_ERROR', 400, { detail: 'Missing stripe-signature header' });
    }

    const rawBody = req.rawBody;
    if (!rawBody || !Buffer.isBuffer(rawBody)) {
      this.logger.warn('Stripe webhook missing raw request body');
      throw new AppError('VALIDATION_ERROR', 400, { detail: 'Missing raw webhook body' });
    }

    const secrets = [this.env?.STRIPE_WEBHOOK_SECRET, this.env?.STRIPE_CONNECT_WEBHOOK_SECRET]
      .map((s) => s?.trim())
      .filter((s): s is string => Boolean(s));

    if (secrets.length === 0) {
      this.logger.warn('Stripe webhook received without configured webhook secrets');
      throw new AppError('VALIDATION_ERROR', 400, { detail: 'Webhook secrets not configured' });
    }

    let event: Stripe.Event | null = null;
    for (const secret of secrets) {
      try {
        event = Stripe.webhooks.constructEvent(rawBody, sig, secret);
        break;
      } catch {
        // Try next secret (platform vs Connect)
      }
    }

    if (!event) {
      this.logger.warn('Stripe webhook signature verification failed');
      throw new AppError('VALIDATION_ERROR', 400, { detail: 'Invalid webhook signature' });
    }

    if (event.livemode) {
      this.logger.warn({ eventRef: event.id }, 'Refusing livemode Stripe webhook event');
      throw new AppError('VALIDATION_ERROR', 400, {
        detail: 'Live Stripe events are not allowed in this phase',
      });
    }

    const payloadJson = JSON.parse(JSON.stringify(event)) as Prisma.InputJsonValue;

    let rowId: string;
    try {
      const created = await this.prisma.providerEvent.create({
        data: {
          eventRef: event.id,
          type: event.type,
          accountRef: event.account ?? null,
          livemode: false,
          payload: payloadJson,
        },
        select: { id: true },
      });
      rowId = created.id;
    } catch (err: unknown) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.providerEvent.findUnique({
          where: { eventRef: event.id },
          select: { id: true, processedAt: true },
        });
        if (existing && existing.processedAt === null) {
          await this.stripeEventsQueue?.removeFailed?.(event.id);
          await this.stripeEventsQueue?.enqueue({
            providerEventId: existing.id,
            eventRef: event.id,
          });
        }
        return { received: true, duplicate: true };
      }
      throw err;
    }

    await this.stripeEventsQueue?.enqueue({
      providerEventId: rowId,
      eventRef: event.id,
    });

    return { received: true };
  }
}
