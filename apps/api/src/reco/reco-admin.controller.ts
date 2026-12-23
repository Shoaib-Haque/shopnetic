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
  adminRecoHiddenListQuerySchema,
  adminRecoHideBodySchema,
  adminRecoLookupQuerySchema,
  adminRecoRailUpdateBodySchema,
  recoRailSchema,
  type AdminRecoHiddenListQuery,
  type AdminRecoHideBody,
  type AdminRecoLookupQuery,
  type AdminRecoRailUpdateBody,
} from '@shopnetic/contracts';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { RecoAdminService } from './reco-admin.service.js';
import { RecoRailsService } from './reco-rails.service.js';

const railUpdatePipe = new ZodBodyPipe(adminRecoRailUpdateBodySchema);
const hideBodyPipe = new ZodBodyPipe(adminRecoHideBodySchema);
const hiddenQueryPipe = new ZodBodyPipe(adminRecoHiddenListQuerySchema);
const lookupQueryPipe = new ZodBodyPipe(adminRecoLookupQuerySchema);
const productIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'Product not found' }),
});

function railParam(raw: string) {
  const rail = recoRailSchema.safeParse(raw);
  if (!rail.success) throw new AppError('NOT_FOUND', 404, { detail: 'Rail not found' });
  return rail.data;
}

/**
 * plan/52 RC5: the admin "Suggestions" page. Reading needs `reco:read` (Service Admin up, RC-T39);
 * switching rails and hiding products need `reco:manage` (Admin, Super Admin, RC-T38).
 */
@Controller('admin/v1/reco')
@UseGuards(StaffAuthGuard, PermissionGuard)
export class AdminRecoController {
  constructor(
    private readonly admin: RecoAdminService,
    private readonly rails: RecoRailsService,
  ) {}

  @Get('settings')
  @RequirePermission(Permission.RECO_READ)
  async settings(@Req() req: Request) {
    return ok(req, await this.admin.settings());
  }

  @Put('settings/:rail')
  @RequirePermission(Permission.RECO_MANAGE)
  async setRail(
    @Req() req: Request,
    @Param('rail') rail: string,
    @Body(railUpdatePipe) body: AdminRecoRailUpdateBody,
    @CurrentActor() actor: Actor,
  ) {
    return ok(req, await this.admin.setRail(railParam(rail), body, actor, requestMeta(req)));
  }

  @Get('hidden')
  @RequirePermission(Permission.RECO_READ)
  async hidden(@Req() req: Request, @Query(hiddenQueryPipe) query: AdminRecoHiddenListQuery) {
    return ok(req, await this.admin.hiddenList(query.cursor));
  }

  @Get('hidden/:productId')
  @RequirePermission(Permission.RECO_READ)
  async hiddenOne(@Req() req: Request, @Param('productId', productIdPipe) productId: string) {
    return ok(req, await this.admin.hiddenOne(productId));
  }

  @Post('hidden')
  @RequirePermission(Permission.RECO_MANAGE)
  async hide(
    @Req() req: Request,
    @Body(hideBodyPipe) body: AdminRecoHideBody,
    @CurrentActor() actor: Actor,
  ) {
    return ok(req, await this.admin.hide(body, actor, requestMeta(req)));
  }

  @Delete('hidden/:productId')
  @HttpCode(200)
  @RequirePermission(Permission.RECO_MANAGE)
  async unhide(
    @Req() req: Request,
    @Param('productId', productIdPipe) productId: string,
    @CurrentActor() actor: Actor,
  ) {
    return ok(req, await this.admin.unhide(productId, actor, requestMeta(req)));
  }

  @Get('lookup')
  @RequirePermission(Permission.RECO_READ)
  async lookup(@Req() req: Request, @Query(lookupQueryPipe) query: AdminRecoLookupQuery) {
    const out = await this.rails.lookup(query.productId);
    if (!out) throw new AppError('NOT_FOUND', 404, { detail: 'Product not found' });
    return ok(req, out);
  }

  @Get('job-runs')
  @RequirePermission(Permission.RECO_READ)
  async jobRuns(@Req() req: Request) {
    return ok(req, await this.admin.jobRuns());
  }
}
