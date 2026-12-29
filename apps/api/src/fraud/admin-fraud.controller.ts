import {
  Body,
  Controller,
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
  adminFraudApproveBodySchema,
  adminFraudCancelBodySchema,
  adminFraudCheckListQuerySchema,
  adminFraudSettingUpdateBodySchema,
  fraudSettingKeySchema,
  type AdminFraudApproveBody,
  type AdminFraudCancelBody,
  type AdminFraudCheckListQuery,
  type AdminFraudSettingUpdateBody,
} from '@shopnetic/contracts';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { AdminFraudService } from './admin-fraud.service.js';

const listQuery = new ZodBodyPipe(adminFraudCheckListQuerySchema);
const approveBody = new ZodBodyPipe(adminFraudApproveBodySchema);
const cancelBody = new ZodBodyPipe(adminFraudCancelBodySchema);
const settingBody = new ZodBodyPipe(adminFraudSettingUpdateBodySchema);
const orderIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' }),
});

/**
 * plan/55 FR2. Deciding needs `fraud:review` (Service Admin up); the limits and the holds switch
 * need `fraud:manage` (Admin up, FR-D4).
 */
@Controller('admin/v1/fraud')
@UseGuards(StaffAuthGuard, PermissionGuard)
export class AdminFraudController {
  constructor(private readonly fraud: AdminFraudService) {}

  @Get('checks')
  @RequirePermission(Permission.FRAUD_REVIEW)
  async list(@Req() req: Request, @Query(listQuery) query: AdminFraudCheckListQuery) {
    return ok(req, await this.fraud.list(query));
  }

  @Get('checks/:orderId')
  @RequirePermission(Permission.FRAUD_REVIEW)
  async get(@Req() req: Request, @Param('orderId', orderIdPipe) orderId: string) {
    return ok(req, await this.fraud.get(orderId));
  }

  @Post('checks/:orderId/approve')
  @HttpCode(200)
  @RequirePermission(Permission.FRAUD_REVIEW)
  async approve(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('orderId', orderIdPipe) orderId: string,
    @Body(approveBody) body: AdminFraudApproveBody,
  ) {
    return ok(req, await this.fraud.approve(actor, orderId, body.note, requestMeta(req)));
  }

  @Post('checks/:orderId/cancel')
  @HttpCode(200)
  @RequirePermission(Permission.FRAUD_REVIEW)
  async cancel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('orderId', orderIdPipe) orderId: string,
    @Body(cancelBody) body: AdminFraudCancelBody,
  ) {
    return ok(req, await this.fraud.cancel(actor, orderId, body, requestMeta(req)));
  }

  @Get('sales-jumps')
  @RequirePermission(Permission.FRAUD_REVIEW)
  async salesJumps(@Req() req: Request) {
    return ok(req, await this.fraud.salesJumps());
  }

  @Get('settings')
  @RequirePermission(Permission.FRAUD_MANAGE)
  async settings(@Req() req: Request) {
    return ok(req, await this.fraud.settings());
  }

  @Put('settings/:key')
  @RequirePermission(Permission.FRAUD_MANAGE)
  async setSetting(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('key') rawKey: string,
    @Body(settingBody) body: AdminFraudSettingUpdateBody,
  ) {
    const key = fraudSettingKeySchema.safeParse(rawKey);
    if (!key.success) throw new AppError('NOT_FOUND', 404, { detail: 'no such limit' });
    return ok(req, await this.fraud.setSetting(actor, key.data, body, requestMeta(req)));
  }
}
