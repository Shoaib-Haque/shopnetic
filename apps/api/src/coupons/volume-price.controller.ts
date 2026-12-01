import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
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
  createVolumePriceInputSchema,
  pauseResumeVolumePriceInputSchema,
  publicVolumePriceQuerySchema,
  updateVolumePriceInputSchema,
  volumePriceListQuerySchema,
  volumeProductOptionQuerySchema,
  type CreateVolumePriceInput,
  type PauseResumeVolumePriceInput,
  type PublicVolumePrice,
  type PublicVolumePriceQuery,
  type UpdateVolumePriceInput,
  type VolumePriceListQuery,
  type VolumePriceView,
  type VolumeProductOption,
  type VolumeProductOptionQuery,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { VolumePriceService } from './volume-price.service.js';

const listQuery = new ZodBodyPipe(volumePriceListQuerySchema);
const optionQuery = new ZodBodyPipe(volumeProductOptionQuerySchema);
const publicQuery = new ZodBodyPipe(publicVolumePriceQuerySchema);
const createBody = new ZodBodyPipe(createVolumePriceInputSchema);
const updateBody = new ZodBodyPipe(updateVolumePriceInputSchema);
const pauseResumeBody = new ZodBodyPipe(pauseResumeVolumePriceInputSchema);
const idPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'Volume price not found' }),
});

type One<T> = { data: T; meta: { requestId: string } };
type Page<T> = { data: T[]; meta: { requestId: string; nextCursor: string | null; count: number } };

/** plan/34 VP7: admin sees every volume price and can pause any (CP-D39). */
@Controller('admin/v1/volume-prices')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.COUPON_MANAGE)
export class AdminVolumePricesController {
  constructor(private readonly volume: VolumePriceService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(listQuery) query: VolumePriceListQuery,
  ): Promise<Page<VolumePriceView>> {
    const page = await this.volume.listAdmin(actor, query);
    return ok(req, page.data, page.meta);
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
  ): Promise<One<VolumePriceView>> {
    return ok(req, await this.volume.getAdmin(actor, id));
  }

  @Post(':id/pause')
  @HttpCode(200)
  async pause(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeVolumePriceInput = {},
  ): Promise<One<VolumePriceView>> {
    return ok(req, await this.volume.pauseAdmin(actor, id, input, requestMeta(req)));
  }

  @Post(':id/resume')
  @HttpCode(200)
  async resume(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeVolumePriceInput = {},
  ): Promise<One<VolumePriceView>> {
    return ok(req, await this.volume.resumeAdmin(actor, id, input, requestMeta(req)));
  }
}

/** plan/34 VP7: a seller's own volume prices. */
@Controller('seller/v1/volume-prices')
@UseGuards(AuthGuard)
export class SellerVolumePricesController {
  constructor(private readonly volume: VolumePriceService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(listQuery) query: VolumePriceListQuery,
  ): Promise<Page<VolumePriceView>> {
    const page = await this.volume.listSeller(actor, query);
    return ok(req, page.data, page.meta);
  }

  @Get('product-options')
  async productOptions(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(optionQuery) query: VolumeProductOptionQuery,
  ): Promise<One<VolumeProductOption[]>> {
    return ok(req, await this.volume.listSellerProductOptions(actor, query));
  }

  @Post()
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(createBody) input: CreateVolumePriceInput,
  ): Promise<One<VolumePriceView>> {
    return ok(req, await this.volume.createSeller(actor, input, requestMeta(req)));
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
  ): Promise<One<VolumePriceView>> {
    return ok(req, await this.volume.getSeller(actor, id));
  }

  @Put(':id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(updateBody) input: UpdateVolumePriceInput,
  ): Promise<One<VolumePriceView>> {
    return ok(req, await this.volume.updateSeller(actor, id, input, requestMeta(req)));
  }

  @Post(':id/pause')
  @HttpCode(200)
  async pause(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeVolumePriceInput = {},
  ): Promise<One<VolumePriceView>> {
    return ok(req, await this.volume.pauseSeller(actor, id, input, requestMeta(req)));
  }

  @Post(':id/resume')
  @HttpCode(200)
  async resume(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeVolumePriceInput = {},
  ): Promise<One<VolumePriceView>> {
    return ok(req, await this.volume.resumeSeller(actor, id, input, requestMeta(req)));
  }

  @Delete(':id')
  async remove(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
  ): Promise<One<VolumePriceView>> {
    return ok(req, await this.volume.deleteSeller(actor, id, requestMeta(req)));
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
  ): Promise<One<VolumePriceView>> {
    return ok(req, await this.volume.restoreSeller(actor, id, requestMeta(req)));
  }
}

/** plan/34 VP7: the live rule for the PDP table. */
@Controller('promotions/v1/volume-prices')
export class PublicVolumePricesController {
  constructor(private readonly volume: VolumePriceService) {}

  @Get('public')
  @Header('Cache-Control', 'public, max-age=60')
  async getPublic(
    @Req() req: Request,
    @Query(publicQuery) query: PublicVolumePriceQuery,
  ): Promise<One<PublicVolumePrice | null>> {
    return ok(req, await this.volume.getPublic(query.sellerId, query.productId));
  }
}
