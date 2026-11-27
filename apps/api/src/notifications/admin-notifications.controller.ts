import { Body, Controller, Get, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  previewNotificationTemplateInputSchema,
  testSendNotificationTemplateInputSchema,
  upsertNotificationTemplateInputSchema,
  type PreviewNotificationTemplateInput,
  type TestSendNotificationTemplateInput,
  type UpsertNotificationTemplateInput,
} from '@shopnetic/contracts';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { NotificationsService } from './notifications.service.js';

const upsertBody = new ZodBodyPipe(upsertNotificationTemplateInputSchema);
const previewBody = new ZodBodyPipe(previewNotificationTemplateInputSchema);
const testSendBody = new ZodBodyPipe(testSendNotificationTemplateInputSchema);

@Controller('admin/v1/notification-templates')
@UseGuards(StaffAuthGuard, PermissionGuard)
export class AdminNotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @RequirePermission(Permission.CMS_MANAGE)
  async list(
    @Req() req: Request,
    @Query('eventKey') eventKey?: string,
    @Query('channel') channel?: string,
    @Query('locale') locale?: string,
  ) {
    return ok(
      req,
      await this.notifications.listTemplates({
        ...(eventKey ? { eventKey } : {}),
        ...(channel ? { channel } : {}),
        ...(locale ? { locale } : {}),
      }),
    );
  }

  @Post()
  @RequirePermission(Permission.CMS_MANAGE)
  async upsert(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(upsertBody) body: UpsertNotificationTemplateInput,
  ) {
    const correlationId = req.header('x-correlation-id');
    return ok(
      req,
      await this.notifications.upsertTemplate(actor.accountId, body, {
        ...(req.ip ? { ip: req.ip } : {}),
        ...(correlationId ? { correlationId } : {}),
      }),
    );
  }

  @Post('preview')
  @HttpCode(200)
  @RequirePermission(Permission.CMS_MANAGE)
  preview(@Req() req: Request, @Body(previewBody) body: PreviewNotificationTemplateInput) {
    return ok(req, this.notifications.previewTemplate(body));
  }

  @Post('test-send')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:template-test-send', limit: 10, windowSeconds: 3600, keyBy: 'actor' })
  @RequirePermission(Permission.CMS_MANAGE)
  async testSend(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(testSendBody) body: TestSendNotificationTemplateInput,
  ) {
    const correlationId = req.header('x-correlation-id');
    return ok(
      req,
      await this.notifications.testSendTemplate(actor.accountId, body, {
        ...(req.ip ? { ip: req.ip } : {}),
        ...(correlationId ? { correlationId } : {}),
      }),
    );
  }
}
