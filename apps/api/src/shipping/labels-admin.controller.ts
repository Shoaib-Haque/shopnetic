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
  adminLabelListQuerySchema,
  carrierBillSchema,
  labelCorrectionSchema,
  lostByCarrierSchema,
  markLabelCheckedSchema,
  switchToOwnStaffSchema,
  type AdminLabelList,
  type AdminLabelListQuery,
  type CarrierBill,
  type CarrierBooking,
  type LabelCorrection,
  type LostByCarrier,
  type MarkLabelChecked,
  type SwitchToOwnStaff,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { LabelsAdminService } from './labels-admin.service.js';

const listQuery = new ZodBodyPipe(adminLabelListQuerySchema);
const correctionBody = new ZodBodyPipe(labelCorrectionSchema);
const billBody = new ZodBodyPipe(carrierBillSchema);
const ownStaffBody = new ZodBodyPipe(switchToOwnStaffSchema);
const lostBody = new ZodBodyPipe(lostByCarrierSchema);
const checkBody = new ZodBodyPipe(markLabelCheckedSchema);
const labelId = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('LABEL_NOT_FOUND', 404, { detail: 'label not found' }),
});
const boxId = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('PARCEL_NOT_FOUND', 404, { detail: 'no such box' }),
});
const WRITE_LIMIT = { name: 'admin:labels', limit: 30, windowSeconds: 60 };

type Envelope<T> = { data: T; meta: { requestId: string } };

/** Admin carrier labels (plan/50 SH-T49, SH-T51, SH-T53, SH-T55). */
@Controller('admin/v1/shipping')
@UseGuards(StaffAuthGuard, PermissionGuard)
export class LabelsAdminController {
  constructor(private readonly labels: LabelsAdminService) {}

  @Get('labels')
  @RequirePermission(Permission.SHIPPING_LABELS_READ)
  async list(
    @Req() req: Request,
    @Query(listQuery) query: AdminLabelListQuery,
  ): Promise<Envelope<AdminLabelList>> {
    return ok(req, await this.labels.list(query));
  }

  @Post('labels/:id/void')
  @HttpCode(200)
  @RequirePermission(Permission.SHIPPING_MANAGE)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async void(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', labelId) id: string,
  ): Promise<Envelope<{ ok: true }>> {
    await this.labels.void(id, actor);
    return ok(req, { ok: true });
  }

  @Post('labels/:id/correction')
  @HttpCode(200)
  @RequirePermission(Permission.SHIPPING_MANAGE)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async correction(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', labelId) id: string,
    @Body(correctionBody) body: LabelCorrection,
  ): Promise<Envelope<CarrierBooking>> {
    return ok(req, { journalId: await this.labels.correction(id, body, actor) });
  }

  @Post('carrier-bills')
  @HttpCode(200)
  @RequirePermission(Permission.SHIPPING_MANAGE)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async bill(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(billBody) body: CarrierBill,
  ): Promise<Envelope<CarrierBooking>> {
    return ok(req, { journalId: await this.labels.bill(body, actor) });
  }

  @Post('boxes/:id/own-staff')
  @HttpCode(200)
  @RequirePermission(Permission.SHIPPING_MANAGE)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async ownStaff(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', boxId) id: string,
    @Body(ownStaffBody) body: SwitchToOwnStaff,
  ): Promise<Envelope<{ ok: true }>> {
    await this.labels.ownStaff(id, body, actor);
    return ok(req, { ok: true });
  }

  @Post('labels/:id/check')
  @HttpCode(200)
  @RequirePermission(Permission.SHIPPING_MANAGE)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async check(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', labelId) id: string,
    @Body(checkBody) body: MarkLabelChecked,
  ): Promise<Envelope<{ labelId: string; clearedReason: string }>> {
    const corr = req.header('x-correlation-id');
    const res = await this.labels.markChecked(id, body, actor, {
      ...(req.ip ? { ip: req.ip } : {}),
      ...(corr ? { correlationId: corr } : {}),
    });
    return ok(req, res);
  }

  @Post('boxes/:id/lost')
  @HttpCode(200)
  @RequirePermission(Permission.SHIPPING_MANAGE)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async lost(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', boxId) id: string,
    @Body(lostBody) body: LostByCarrier,
  ): Promise<Envelope<{ boxId: string; sellerCompensationMinor: number }>> {
    const corr = req.header('x-correlation-id');
    const res = await this.labels.lostByCarrier(id, body, actor, {
      ...(req.ip ? { ip: req.ip } : {}),
      ...(corr ? { correlationId: corr } : {}),
    });
    return ok(req, res);
  }
}
