import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  updateShippingPriceRequestSchema,
  type ShippingPriceView,
  type UpdateShippingPriceRequest,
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
import { ShippingPriceService } from './shipping-price.service.js';

const updateBody = new ZodBodyPipe(updateShippingPriceRequestSchema);

type Envelope<T> = { data: T; meta: { requestId: string } };

@Controller('admin/v1/shipping-price')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.SHIPPING_MANAGE)
export class ShippingPriceController {
  constructor(private readonly shippingPrice: ShippingPriceService) {}

  @Get()
  async get(@Req() req: Request): Promise<Envelope<ShippingPriceView>> {
    return ok(req, await this.shippingPrice.getView());
  }

  @Put()
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:shipping-price', limit: 30, windowSeconds: 60 })
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(updateBody) body: UpdateShippingPriceRequest,
  ): Promise<Envelope<ShippingPriceView>> {
    return ok(req, await this.shippingPrice.update(body, actor, meta(req)));
  }
}
