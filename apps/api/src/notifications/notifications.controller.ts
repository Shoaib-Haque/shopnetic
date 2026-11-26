import { Body, Controller, Get, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  notificationListQuerySchema,
  notificationReadRequestSchema,
  type NotificationItem,
  type NotificationReadRequest,
  type NotificationReadResponse,
  type NotificationUnreadCount,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { NotificationsService } from './notifications.service.js';

const readBody = new ZodBodyPipe(notificationReadRequestSchema);

@Controller('notifications/v1')
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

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
  ): Promise<{ data: NotificationUnreadCount; meta: { requestId: string } }> {
    return ok(req, await this.notifications.unreadCount(actor.accountId));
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
}
