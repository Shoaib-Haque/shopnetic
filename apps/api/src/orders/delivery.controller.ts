import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  attemptFailedRequestSchema,
  deliverRequestSchema,
  deliveryListQuerySchema,
  deliveryPickupRequestSchema,
  type AttemptFailedRequest,
  type DeliverRequest,
  type DeliveryCounts,
  type DeliveryListQuery,
  type DeliveryParcel,
  type DeliveryPickupRequest,
} from '@shopnetic/contracts';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { DeliveryService } from './delivery.service.js';

const listQuery = new ZodBodyPipe(deliveryListQuerySchema);
const pickupBody = new ZodBodyPipe(deliveryPickupRequestSchema);
const attemptBody = new ZodBodyPipe(attemptFailedRequestSchema);
const deliverBody = new ZodBodyPipe(deliverRequestSchema);
const parcelId = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('PARCEL_NOT_FOUND', 404, { detail: 'parcel not found' }),
});

type Envelope<T> = { data: T; meta: { requestId: string } };

/** Delivery staff only (plan/42 sections 5 and 7). */
@Controller('delivery/v1/parcels')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.ORDER_DELIVER)
export class DeliveryController {
  constructor(private readonly delivery: DeliveryService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(listQuery) query: DeliveryListQuery,
  ): Promise<{
    data: DeliveryParcel[];
    meta: { requestId: string; nextCursor: string | null; counts: DeliveryCounts };
  }> {
    const page = await this.delivery.list(actor, query);
    return ok(req, page.data, { nextCursor: page.nextCursor, counts: page.counts });
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', parcelId) id: string,
  ): Promise<Envelope<DeliveryParcel>> {
    return ok(req, await this.delivery.get(actor, id));
  }

  @Post(':id/take')
  @HttpCode(200)
  async take(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', parcelId) id: string,
  ): Promise<Envelope<DeliveryParcel>> {
    return ok(req, await this.delivery.take(actor, id, meta(req)));
  }

  @Post(':id/release')
  @HttpCode(204)
  async release(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', parcelId) id: string,
  ): Promise<void> {
    await this.delivery.release(actor, id, meta(req));
  }

  @Post(':id/pickup')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'delivery:pickup', limit: 60, windowSeconds: 60 })
  async pickup(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', parcelId) id: string,
    @Body(pickupBody) body: DeliveryPickupRequest,
  ): Promise<Envelope<DeliveryParcel>> {
    return ok(req, await this.delivery.pickup(actor, id, body.parcelCode));
  }

  @Post(':id/attempt-failed')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'delivery:attempt', limit: 60, windowSeconds: 60 })
  async attemptFailed(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', parcelId) id: string,
    @Body(attemptBody) body: AttemptFailedRequest,
  ): Promise<Envelope<DeliveryParcel>> {
    return ok(req, await this.delivery.attemptFailed(actor, id, body, meta(req)));
  }

  @Post(':id/deliver')
  @HttpCode(204)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'delivery:deliver', limit: 30, windowSeconds: 60 })
  async deliver(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', parcelId) id: string,
    @Body(deliverBody) body: DeliverRequest,
  ): Promise<void> {
    await this.delivery.deliver(actor, id, body, meta(req));
  }
}
