import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  createSizeChartRequestSchema,
  sizeChartListStatusSchema,
  updateSizeChartRequestSchema,
  type CreateSizeChartRequest,
  type UpdateSizeChartRequest,
} from '@shopnetic/contracts';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { SizeChartService } from './size-chart.service.js';

const createBody = new ZodBodyPipe(createSizeChartRequestSchema);
const updateBody = new ZodBodyPipe(updateSizeChartRequestSchema);
const idPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'Size table not found' }),
});

/** plan/54 SR-T22: size tables edited by staff. */
@Controller('admin/v1/size-charts')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.ATTRIBUTE_MANAGE)
export class SizeChartController {
  constructor(private readonly charts: SizeChartService) {}

  @Get()
  async list(@Req() req: Request, @Query('status') status?: string) {
    return ok(
      req,
      await this.charts.list(sizeChartListStatusSchema.safeParse(status).data ?? 'active'),
    );
  }

  @Get(':id')
  async get(@Req() req: Request, @Param('id', idPipe) id: string) {
    return ok(req, await this.charts.get(id));
  }

  @Post()
  @HttpCode(201)
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(createBody) body: CreateSizeChartRequest,
  ) {
    return ok(req, await this.charts.create(body, actor, requestMeta(req)));
  }

  @Patch(':id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(updateBody) body: UpdateSizeChartRequest,
  ) {
    return ok(req, await this.charts.update(id, body, actor, requestMeta(req)));
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.charts.remove(id, actor, requestMeta(req));
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
  ) {
    return ok(req, await this.charts.restore(id, actor, requestMeta(req)));
  }
}
