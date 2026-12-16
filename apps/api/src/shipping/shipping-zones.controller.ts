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
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  createShippingZoneRequestSchema,
  updateShippingSettingsRequestSchema,
  updateShippingZoneRequestSchema,
  type CreateShippingZoneRequest,
  type ShippingAdminView,
  type ShippingSettingsView,
  type ShippingZoneView,
  type UpdateShippingSettingsRequest,
  type UpdateShippingZoneRequest,
} from '@shopnetic/contracts';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ShippingZonesService } from './shipping-zones.service.js';

const createBody = new ZodBodyPipe(createShippingZoneRequestSchema);
const updateBody = new ZodBodyPipe(updateShippingZoneRequestSchema);
const settingsBody = new ZodBodyPipe(updateShippingSettingsRequestSchema);
const WRITE_LIMIT = { name: 'admin:shipping', limit: 30, windowSeconds: 60 };

type Envelope<T> = { data: T; meta: { requestId: string } };

@Controller('admin/v1/shipping')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.SHIPPING_MANAGE)
export class ShippingZonesController {
  constructor(private readonly zones: ShippingZonesService) {}

  @Get()
  async get(@Req() req: Request): Promise<Envelope<ShippingAdminView>> {
    return ok(req, await this.zones.getAll());
  }

  @Put('settings')
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async updateSettings(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(settingsBody) body: UpdateShippingSettingsRequest,
  ): Promise<Envelope<ShippingSettingsView>> {
    return ok(req, await this.zones.updateSettings(body, actor, meta(req)));
  }

  @Post('zones')
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(createBody) body: CreateShippingZoneRequest,
  ): Promise<Envelope<ShippingZoneView>> {
    return ok(req, await this.zones.create(body, actor, meta(req)));
  }

  @Put('zones/:id')
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(updateBody) body: UpdateShippingZoneRequest,
  ): Promise<Envelope<ShippingZoneView>> {
    return ok(req, await this.zones.update(id, body, actor, meta(req)));
  }

  @Delete('zones/:id')
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async archive(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Envelope<{ id: string }>> {
    return ok(req, await this.zones.archive(id, actor, meta(req)));
  }

  @Post('zones/:id/restore')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async restore(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Envelope<ShippingZoneView>> {
    return ok(req, await this.zones.restore(id, actor, meta(req)));
  }
}
