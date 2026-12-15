import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  markThreadReadBodySchema,
  messageUploadUrlBodySchema,
  startThreadBodySchema,
  type MarkThreadReadBody,
  type MessageUploadUrlBody,
  type StartThreadBody,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { BuyerActiveGuard } from '../auth/buyer-active.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { ok } from '../common/envelope.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { MessagingService } from './messaging.service.js';

const startThreadBody = new ZodBodyPipe(startThreadBodySchema);
const uploadUrlBody = new ZodBodyPipe(messageUploadUrlBodySchema);
const markReadBody = new ZodBodyPipe(markThreadReadBodySchema);

@Controller('messaging/v1')
@UseGuards(AuthGuard, BuyerActiveGuard, PermissionGuard)
@RequirePermission(Permission.MESSAGE_SEND)
export class BuyerMessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get('threads')
  async listThreads(@Req() req: Request, @CurrentActor() actor: Actor, @Query() rawQuery: unknown) {
    return ok(req, await this.messaging.listBuyerThreads(actor.accountId, rawQuery));
  }

  @Post('threads')
  @HttpCode(200)
  async startThread(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(startThreadBody) body: StartThreadBody,
  ) {
    return ok(req, await this.messaging.startThread('buyer', actor, body));
  }

  @Get('threads/:id/messages')
  async listMessages(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() rawQuery: unknown,
  ) {
    return ok(req, await this.messaging.listMessages('buyer', actor, id, rawQuery));
  }

  @Post('threads/:id/messages')
  @HttpCode(201)
  async sendMessage(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    return ok(req, await this.messaging.sendMessage('buyer', actor, id, rawBody));
  }

  @Post('threads/:id/read')
  @HttpCode(200)
  async markRead(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(markReadBody) body: MarkThreadReadBody,
  ) {
    return ok(req, await this.messaging.markThreadRead('buyer', actor, id, body.lastReadMessageId));
  }

  @Post('threads/:id/mute')
  @HttpCode(200)
  async toggleMute(@Req() req: Request, @CurrentActor() actor: Actor, @Param('id') id: string) {
    return ok(req, await this.messaging.toggleBuyerMute(actor.accountId, id));
  }

  @Post('threads/:id/upload-url')
  @HttpCode(200)
  async uploadUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(uploadUrlBody) body: MessageUploadUrlBody,
  ) {
    return ok(
      req,
      await this.messaging.createUploadUrl('buyer', actor, id, body.fileName, body.contentType),
    );
  }

  @Get('threads/:id/attachments/:attachmentId')
  async getAttachmentView(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return ok(req, await this.messaging.getAttachmentViewUrl('buyer', actor, id, attachmentId));
  }

  @Post('threads/:id/report')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'messaging:report', limit: 15, windowSeconds: 60 })
  @HttpCode(201)
  async reportMessage(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    return ok(req, await this.messaging.reportMessage('buyer', actor, id, rawBody));
  }
}
