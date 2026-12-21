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
import { Permission } from '@shopnetic/auth';
import {
  adminCancelReturnRequestSchema,
  adminForceAcceptReturnRequestSchema,
  adminSwitchReturnToOwnStaffRequestSchema,
  type AdminSwitchReturnToOwnStaffRequest,
  adminReturnListQuerySchema,
  reassignRequestSchema,
  type AdminCancelReturnRequest,
  type AdminForceAcceptReturnRequest,
  type ReassignRequest,
} from '@shopnetic/contracts';
import type { Actor } from '@shopnetic/auth';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { AdminDeliveriesService } from './admin-deliveries.service.js';
import { ReturnsService } from './returns.service.js';

const cancelBody = new ZodBodyPipe(adminCancelReturnRequestSchema);
const forceAcceptBody = new ZodBodyPipe(adminForceAcceptReturnRequestSchema);
const ownStaffBody = new ZodBodyPipe(adminSwitchReturnToOwnStaffRequestSchema);
const reassignBody = new ZodBodyPipe(reassignRequestSchema);

@Controller('admin/v1/returns')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.RETURN_READ)
export class AdminReturnsController {
  constructor(
    private readonly returns: ReturnsService,
    private readonly deliveries: AdminDeliveriesService,
  ) {}

  @Get()
  async list(@Req() req: Request, @Query() rawQuery: unknown) {
    const query = adminReturnListQuerySchema.parse(rawQuery ?? {});
    const res = await this.returns.listAdminReturns(query);
    return ok(req, res.data, { nextCursor: res.nextCursor });
  }

  @Get(':returnNumber')
  async get(@Req() req: Request, @Param('returnNumber') returnNumber: string) {
    return ok(req, await this.returns.getAdminReturn(returnNumber));
  }

  /** plan/47 RT3: a card refund refused for good is tried again (new key, same amounts). */
  @Post(':returnNumber/refund')
  @HttpCode(200)
  @RequirePermission(Permission.RETURN_MANAGE)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:return-refund-retry', limit: 20, windowSeconds: 60 })
  async retryRefund(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
  ) {
    return ok(req, await this.returns.retryAdminReturnRefund(actor, returnNumber));
  }

  /** plan/47 RT5 (RT-T22): cancel before pickup, with a reason. */
  @Post(':returnNumber/cancel')
  @HttpCode(200)
  @RequirePermission(Permission.RETURN_MANAGE)
  async cancel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
    @Body(cancelBody) body: AdminCancelReturnRequest,
  ) {
    return ok(req, await this.returns.adminCancelReturn(actor, returnNumber, body, meta(req)));
  }

  /** plan/47 RT5 (RT-T22): accept a return whose items were lost on the way, with a note. */
  @Post(':returnNumber/force-accept')
  @HttpCode(200)
  @RequirePermission(Permission.RETURN_MANAGE)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:return-force-accept', limit: 20, windowSeconds: 60 })
  async forceAccept(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
    @Body(forceAcceptBody) body: AdminForceAcceptReturnRequest,
  ) {
    return ok(req, await this.returns.adminForceAcceptReturn(actor, returnNumber, body, meta(req)));
  }

  /** plan/50 SH-T77: a carrier return or send-back the carrier has not scanned goes to own staff. */
  @Post(':returnNumber/own-staff')
  @HttpCode(200)
  @RequirePermission(Permission.RETURN_MANAGE)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:return-own-staff', limit: 20, windowSeconds: 60 })
  async switchToOwnStaff(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
    @Body(ownStaffBody) body: AdminSwitchReturnToOwnStaffRequest,
  ) {
    return ok(
      req,
      await this.returns.adminSwitchReturnToOwnStaff(actor, returnNumber, body, meta(req)),
    );
  }

  /** plan/47 RT5 (RT-T22): give the pickup or send-back trip to another driver, or the pool. */
  @Post(':returnNumber/reassign')
  @HttpCode(200)
  @RequirePermission(Permission.RETURN_MANAGE)
  async reassign(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
    @Body(reassignBody) body: ReassignRequest,
  ) {
    const id = await this.returns.adminReturnId(returnNumber);
    if (!id) throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
    await this.deliveries.reassignReturn(actor, id, body, meta(req));
    return ok(req, await this.returns.getAdminReturn(returnNumber));
  }

  /** Delivery staff a trip can be given to (same list as parcels). */
  @Get('-/delivery-staff')
  async deliveryStaff(@Req() req: Request) {
    return ok(req, await this.deliveries.staff());
  }
}
