import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Optional,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import type { Actor } from '@shopnetic/auth';
import {
  marketingOptOutInputSchema,
  notificationAudienceSchema,
  notificationListQuerySchema,
  notificationReadRequestSchema,
  pushSubscriptionInputSchema,
  updateNotificationPreferencesInputSchema,
  type MarketingOptOutInput,
  type NotificationItem,
  type NotificationReadRequest,
  type NotificationReadResponse,
  type NotificationUnreadCount,
  type PushSubscriptionInput,
  type UpdateNotificationPreferencesInput,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { NotificationsService } from './notifications.service.js';

const readBody = new ZodBodyPipe(notificationReadRequestSchema);
const prefsBody = new ZodBodyPipe(updateNotificationPreferencesInputSchema);
const marketingOptOutBody = new ZodBodyPipe(marketingOptOutInputSchema);
const pushSubscribeBody = new ZodBodyPipe(pushSubscriptionInputSchema);
const pushUnsubscribeBody = new ZodBodyPipe(z.object({ endpoint: z.string().url().max(2048) }));

@Controller('notifications/v1')
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    @Optional() @Inject(API_ENV) private readonly env?: ApiEnv,
  ) {}

  @Get('push/public-key')
  getPushPublicKey(@Req() req: Request) {
    return ok(req, { publicKey: this.env?.VAPID_PUBLIC_KEY ?? null });
  }

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() query: unknown,
  ): Promise<{
    data: NotificationItem[];
    meta: { requestId: string; nextCursor: string | null; unreadCount: number };
  }> {
    const parsed = notificationListQuerySchema.parse(query);
    const res = await this.notifications.list(actor.accountId, parsed);
    return ok(req, res.data, res.meta);
  }

  @Get('unread-count')
  async unreadCount(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query('audience') audienceRaw?: unknown,
  ): Promise<{ data: NotificationUnreadCount; meta: { requestId: string } }> {
    const audience = notificationAudienceSchema.optional().parse(audienceRaw);
    return ok(req, await this.notifications.unreadCount(actor.accountId, audience));
  }

  @Post('read')
  @HttpCode(200)
  async markRead(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(readBody) body: NotificationReadRequest,
  ): Promise<{ data: NotificationReadResponse; meta: { requestId: string } }> {
    return ok(req, await this.notifications.markRead(actor.accountId, body));
  }

  @Get('preferences')
  async getPreferences(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query('audience') audienceRaw?: unknown,
  ) {
    const audience =
      audienceRaw !== undefined ? notificationAudienceSchema.parse(audienceRaw) : undefined;
    return ok(req, await this.notifications.getPreferences(actor.accountId, audience));
  }

  @Put('preferences')
  async updatePreferences(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(prefsBody) body: UpdateNotificationPreferencesInput,
    @Query('audience') audienceRaw?: unknown,
  ) {
    const audience =
      audienceRaw !== undefined ? notificationAudienceSchema.parse(audienceRaw) : undefined;
    return ok(req, await this.notifications.updatePreferences(actor.accountId, body, audience));
  }

  @Post('preferences/marketing-opt-out')
  @HttpCode(200)
  async setMarketingOptOut(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(marketingOptOutBody) body: MarketingOptOutInput,
    @Query('audience') audienceRaw?: unknown,
  ) {
    const audience =
      audienceRaw !== undefined ? notificationAudienceSchema.parse(audienceRaw) : undefined;
    return ok(req, await this.notifications.setMarketingOptOut(actor.accountId, body, audience));
  }

  @Post('push/subscribe')
  @HttpCode(200)
  async subscribePush(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(pushSubscribeBody) body: PushSubscriptionInput,
  ) {
    return ok(req, await this.notifications.registerPushSubscription(actor.accountId, body));
  }

  @Post('push/unsubscribe')
  @HttpCode(200)
  async unsubscribePush(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(pushUnsubscribeBody) body: { endpoint: string },
  ) {
    return ok(req, await this.notifications.revokePushSubscription(actor.accountId, body.endpoint));
  }
}
