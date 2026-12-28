import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  abortUploadRequestSchema,
  chooseBackgroundRequestSchema,
  createMediaRequestSchema,
  putMediaTagRequestSchema,
  reorderMediaRequestSchema,
  updateMediaRequestSchema,
  type AbortUploadRequest,
  type ChooseBackgroundRequest,
  type CreateMediaRequest,
  type MediaAsset,
  type MediaStatus,
  type PutMediaTagRequest,
  type ReorderMediaRequest,
  type UpdateMediaRequest,
} from '@shopnetic/contracts';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { MediaService } from './media.service.js';

const createBody = new ZodBodyPipe(createMediaRequestSchema);
const updateBody = new ZodBodyPipe(updateMediaRequestSchema);
const tagBody = new ZodBodyPipe(putMediaTagRequestSchema);
const reorderBody = new ZodBodyPipe(reorderMediaRequestSchema);
const backgroundBody = new ZodBodyPipe(chooseBackgroundRequestSchema);
const abortBody = new ZodBodyPipe(abortUploadRequestSchema);

type Envelope<T> = { data: T; meta: { requestId: string; count?: number } };

@Controller('admin/v1')
@UseGuards(StaffAuthGuard, PermissionGuard, RateLimitGuard)
@RequirePermission(Permission.PRODUCT_MANAGE)
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Get('products/:productId/media')
  async listForProduct(
    @Req() req: Request,
    @Param('productId') productId: string,
    @Query('status') status?: MediaStatus,
  ): Promise<Envelope<MediaAsset[]>> {
    const items = await this.media.listForOwner('product', productId, status);
    const base = ok(req, items);
    return { data: base.data, meta: { ...base.meta, count: items.length } };
  }

  @Put('products/:productId/media/reorder')
  @RateLimit({ name: 'media:reorder', limit: 30, windowSeconds: 60 })
  async reorderForProduct(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('productId') productId: string,
    @Body(reorderBody) body: ReorderMediaRequest,
  ): Promise<Envelope<MediaAsset[]>> {
    const items = await this.media.reorder(
      'product',
      productId,
      body.mediaAssetIds,
      actor,
      meta(req),
    );
    const base = ok(req, items);
    return { data: base.data, meta: { ...base.meta, count: items.length } };
  }

  @Post('products/:productId/media')
  @HttpCode(201)
  @RateLimit({ name: 'media:create', limit: 60, windowSeconds: 60 })
  async createForProduct(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('productId') productId: string,
    @Body(createBody) body: CreateMediaRequest,
  ): Promise<Envelope<MediaAsset>> {
    return ok(req, await this.media.create('product', productId, body, actor, meta(req)));
  }

  @Post('media/upload-abort')
  @HttpCode(200)
  @RateLimit({ name: 'media:abort', limit: 60, windowSeconds: 60 })
  async abortUpload(
    @Req() req: Request,
    @Body(abortBody) body: AbortUploadRequest,
  ): Promise<Envelope<{ aborted: boolean }>> {
    const deleted = await this.media.deleteTempFile(body.fileKey);
    return ok(req, { aborted: deleted });
  }

  @Get('media/:id')
  async get(@Req() req: Request, @Param('id') id: string): Promise<Envelope<MediaAsset>> {
    return ok(req, await this.media.get(id));
  }

  @Patch('media/:id')
  @RateLimit({ name: 'media:update', limit: 60, windowSeconds: 60 })
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(updateBody) body: UpdateMediaRequest,
  ): Promise<Envelope<MediaAsset>> {
    return ok(req, await this.media.update(id, body, actor, meta(req)));
  }

  /** plan/54 SR9: the uploaded photo, or the one without its background. */
  @Put('media/:id/background')
  @RateLimit({ name: 'media:background', limit: 60, windowSeconds: 60 })
  async chooseBackground(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(backgroundBody) body: ChooseBackgroundRequest,
  ): Promise<Envelope<MediaAsset>> {
    return ok(req, await this.media.chooseBackground(id, body, actor, meta(req)));
  }

  @Delete('media/:id')
  @HttpCode(204)
  async remove(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ): Promise<void> {
    await this.media.remove(id, actor, meta(req));
  }

  @Put('media/:id/tags/:optionTypeId')
  @RateLimit({ name: 'media:tag', limit: 60, windowSeconds: 60 })
  async putTag(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('optionTypeId') optionTypeId: string,
    @Body(tagBody) body: PutMediaTagRequest,
  ): Promise<Envelope<MediaAsset>> {
    return ok(
      req,
      await this.media.putTag(
        id,
        optionTypeId,
        body.optionValueId,
        actor,
        meta(req),
        body.expectedUpdatedAt,
      ),
    );
  }

  @Delete('media/:id/tags/:optionTypeId')
  @HttpCode(204)
  async removeTag(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('optionTypeId') optionTypeId: string,
  ): Promise<void> {
    await this.media.removeTag(id, optionTypeId, actor, meta(req));
  }
}
