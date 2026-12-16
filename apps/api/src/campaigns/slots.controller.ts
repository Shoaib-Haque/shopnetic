import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  adminSlotListQuerySchema,
  adminSlotOrderBodySchema,
  slotImageUploadUrlRequestSchema,
  slotItemCreateBodySchema,
  slotItemUpdateBodySchema,
  slotVersionBodySchema,
  type AdminSlotListQuery,
  type AdminSlotOrderBody,
  type SlotImageUploadUrlRequest,
  type SlotItemCreateBody,
  type SlotItemUpdateBody,
  type SlotVersionBody,
} from '@shopnetic/contracts';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { StorageService } from '../storage/storage.service.js';
import { SlotsService } from './slots.service.js';

const listQueryPipe = new ZodBodyPipe(adminSlotListQuerySchema);
const createBodyPipe = new ZodBodyPipe(slotItemCreateBodySchema);
const updateBodyPipe = new ZodBodyPipe(slotItemUpdateBodySchema);
const orderBodyPipe = new ZodBodyPipe(adminSlotOrderBodySchema);
const versionBodyPipe = new ZodBodyPipe(slotVersionBodySchema);
const imageUploadBodyPipe = new ZodBodyPipe(slotImageUploadUrlRequestSchema);
const idPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'Slot item not found' }),
});

/** plan/49 section 4.2d: admin merchandising slots. */
@Controller('admin/v1/slots')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.CAMPAIGN_MANAGE)
export class AdminSlotsController {
  constructor(
    private readonly slots: SlotsService,
    private readonly storage: StorageService,
  ) {}

  @Post('image-upload-url')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:slot-image-upload', limit: 30, windowSeconds: 60 })
  async imageUploadUrl(
    @Req() req: Request,
    @Body(imageUploadBodyPipe) body: SlotImageUploadUrlRequest,
  ) {
    return ok(req, await this.storage.createSlotImageUploadUrl(body));
  }

  @Get()
  async list(@Req() req: Request, @Query(listQueryPipe) query: AdminSlotListQuery) {
    return ok(req, await this.slots.list(query));
  }

  @Post()
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(createBodyPipe) body: SlotItemCreateBody,
  ) {
    return ok(req, await this.slots.create(actor, body, requestMeta(req)));
  }

  @Put('order')
  async order(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(orderBodyPipe) body: AdminSlotOrderBody,
  ) {
    return ok(req, await this.slots.order(actor, body, requestMeta(req)));
  }

  @Put(':id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(updateBodyPipe) body: SlotItemUpdateBody,
  ) {
    return ok(req, await this.slots.update(actor, id, body, requestMeta(req)));
  }

  @Post(':id/end-now')
  @HttpCode(200)
  async endNow(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(versionBodyPipe) body: SlotVersionBody,
  ) {
    return ok(req, await this.slots.endNow(actor, id, body, requestMeta(req)));
  }

  @Delete(':id')
  async remove(@Req() req: Request, @CurrentActor() actor: Actor, @Param('id', idPipe) id: string) {
    return ok(req, await this.slots.remove(actor, id, requestMeta(req)));
  }
}
