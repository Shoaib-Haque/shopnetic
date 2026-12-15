import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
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
  startOrderThreadBodySchema,
  type MarkThreadReadBody,
  type MessageUploadUrlBody,
  type StartOrderThreadBody,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { MessagingService } from './messaging.service.js';

const startThreadBody = new ZodBodyPipe(startOrderThreadBodySchema);
const uploadUrlBody = new ZodBodyPipe(messageUploadUrlBodySchema);
const markReadBody = new ZodBodyPipe(markThreadReadBodySchema);

@Controller('seller/v1/messaging')
@UseGuards(AuthGuard, PermissionGuard)
@RequirePermission(Permission.SELLER_MESSAGES_REPLY)
export class SellerMessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get('threads')
  async listThreads(@Req() req: Request, @CurrentActor() actor: Actor, @Query() rawQuery: unknown) {
    return ok(req, await this.messaging.listSellerThreads(actor, rawQuery));
  }

  @Post('threads')
  @HttpCode(200)
  async startThread(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(startThreadBody) body: StartOrderThreadBody,
  ) {
    return ok(req, await this.messaging.startOrderThread('seller', actor, body.subOrderId));
  }

  @Get('threads/:id/messages')
  async listMessages(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() rawQuery: unknown,
  ) {
    return ok(req, await this.messaging.listMessages('seller', actor, id, rawQuery));
  }

  @Post('threads/:id/messages')
  @HttpCode(201)
  async sendMessage(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    return ok(req, await this.messaging.sendMessage('seller', actor, id, rawBody));
  }

  @Post('threads/:id/read')
  @HttpCode(200)
  async markRead(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(markReadBody) body: MarkThreadReadBody,
  ) {
    return ok(
      req,
      await this.messaging.markThreadRead('seller', actor, id, body.lastReadMessageId),
    );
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
      await this.messaging.createUploadUrl('seller', actor, id, body.fileName, body.contentType),
    );
  }

  @Get('threads/:id/attachments/:attachmentId')
  async getAttachmentView(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return ok(req, await this.messaging.getAttachmentViewUrl('seller', actor, id, attachmentId));
  }

  @Get('saved-replies')
  async listSavedReplies(@Req() req: Request, @CurrentActor() actor: Actor) {
    return ok(req, await this.messaging.listSavedReplies(actor));
  }

  @Post('saved-replies')
  @HttpCode(201)
  async createSavedReply(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() rawBody: unknown,
  ) {
    return ok(req, await this.messaging.createSavedReply(actor, rawBody));
  }

  @Patch('saved-replies/:id')
  async updateSavedReply(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    return ok(req, await this.messaging.updateSavedReply(actor, id, rawBody));
  }

  @Delete('saved-replies/:id')
  async deleteSavedReply(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ) {
    return ok(req, await this.messaging.deleteSavedReply(actor, id));
  }

  @Post('saved-replies/reorder')
  @HttpCode(200)
  async reorderSavedReplies(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() rawBody: unknown,
  ) {
    return ok(req, await this.messaging.reorderSavedReplies(actor, rawBody));
  }
}
