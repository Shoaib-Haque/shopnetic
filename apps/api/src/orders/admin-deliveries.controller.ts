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
  adminParcelListQuerySchema,
  reassignRequestSchema,
  type AdminParcel,
  type AdminParcelListQuery,
  type AdminParcelPage,
  type DeliveryStaff,
  type ReassignRequest,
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
import { AdminDeliveriesService } from './admin-deliveries.service.js';

const listQuery = new ZodBodyPipe(adminParcelListQuerySchema);
const reassignBody = new ZodBodyPipe(reassignRequestSchema);
const parcelId = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('PARCEL_NOT_FOUND', 404, { detail: 'parcel not found' }),
});

type Envelope<T> = { data: T; meta: { requestId: string } };

/** Every parcel, for admins (plan/42 sections 7 and 8). Delivery staff do not have `order:manage`. */
@Controller('admin/v1/deliveries')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.ORDER_MANAGE)
export class AdminDeliveriesController {
  constructor(private readonly deliveries: AdminDeliveriesService) {}

  @Get()
  async list(
    @Req() req: Request,
    @Query(listQuery) query: AdminParcelListQuery,
  ): Promise<{
    data: AdminParcel[];
    meta: { requestId: string; nextCursor: string | null; counts: AdminParcelPage['counts'] };
  }> {
    const page = await this.deliveries.list(query);
    return ok(req, page.data, { nextCursor: page.nextCursor, counts: page.counts });
  }

  @Get('staff')
  async staff(@Req() req: Request): Promise<Envelope<DeliveryStaff[]>> {
    return ok(req, await this.deliveries.staff());
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @Param('id', parcelId) id: string,
  ): Promise<Envelope<AdminParcel>> {
    return ok(req, await this.deliveries.get(id));
  }

  @Post(':id/reassign')
  @HttpCode(200)
  async reassign(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', parcelId) id: string,
    @Body(reassignBody) body: ReassignRequest,
  ): Promise<Envelope<AdminParcel>> {
    return ok(req, await this.deliveries.reassign(actor, id, body, meta(req)));
  }

  @Post('returns/:id/reassign')
  @HttpCode(200)
  async reassignReturn(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', parcelId) id: string,
    @Body(reassignBody) body: ReassignRequest,
  ) {
    return ok(req, await this.deliveries.reassignReturn(actor, id, body, meta(req)));
  }

  @Post(':id/flag-check')
  @HttpCode(200)
  async checkFlag(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', parcelId) id: string,
  ): Promise<Envelope<AdminParcel>> {
    return ok(req, await this.deliveries.checkFlag(actor, id, meta(req)));
  }

  @Post(':id/refund')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:refund-retry', limit: 20, windowSeconds: 60 })
  async retryRefund(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', parcelId) id: string,
  ): Promise<Envelope<AdminParcel>> {
    return ok(req, await this.deliveries.retryRefund(actor, id, meta(req)));
  }
}
