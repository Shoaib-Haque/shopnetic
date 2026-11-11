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
import { Permission, type Actor } from '@shopnetic/auth';
import {
  reviewShadowDraftRequestSchema,
  type ListShadowDraftsQuery,
  type ProductShadowDraftDto,
  type ReviewShadowDraftRequest,
  type ShadowDraftDiffResponse,
  type ShadowDraftListResponse,
  type ShadowDraftOwnerType,
  type ShadowDraftStatus,
} from '@shopnetic/contracts';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { ShadowDraftService } from './services/shadow-draft.service.js';

const reviewBody = new ZodBodyPipe(reviewShadowDraftRequestSchema);

type Envelope<T> = {
  data: T;
  meta: {
    requestId: string;
    count?: number;
    nextCursor?: string | null;
    totalCount?: number;
    totalPending?: number;
  };
};

/**
 * Admin controller for Product Shadow Draft review queue (plan/32 §6).
 */
@Controller('admin/v1/catalog/shadow-drafts')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.PRODUCT_APPROVE)
export class ShadowDraftController {
  constructor(private readonly shadowDrafts: ShadowDraftService) {}

  @Get()
  async list(
    @Req() req: Request,
    @Query('status') status?: ShadowDraftStatus,
    @Query('ownerType') ownerType?: ShadowDraftOwnerType,
    @Query('search') search?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ): Promise<Envelope<ProductShadowDraftDto[]>> {
    const query: ListShadowDraftsQuery = {
      limit: limit ? Number(limit) : 20,
      ...(status ? { status } : {}),
      ...(ownerType ? { ownerType } : {}),
      ...(search ? { search } : {}),
      ...(cursor ? { cursor } : {}),
    };
    const res: ShadowDraftListResponse = await this.shadowDrafts.list(query);
    const base = ok(req, res.items);
    return {
      data: base.data,
      meta: {
        ...base.meta,
        count: res.items.length,
        nextCursor: res.nextCursor,
        ...(res.totalCount !== undefined ? { totalCount: res.totalCount } : {}),
        ...(res.totalPending !== undefined ? { totalPending: res.totalPending } : {}),
      },
    };
  }

  @Get('count')
  async countPending(@Req() req: Request): Promise<Envelope<{ count: number }>> {
    const res = await this.shadowDrafts.countPending();
    const base = ok(req, res);
    return {
      data: base.data,
      meta: base.meta,
    };
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @Param('id') id: string,
  ): Promise<Envelope<ProductShadowDraftDto>> {
    const res = await this.shadowDrafts.get(id);
    const base = ok(req, res);
    return {
      data: base.data,
      meta: base.meta,
    };
  }

  @Get(':id/diff')
  async getDiff(
    @Req() req: Request,
    @Param('id') id: string,
  ): Promise<Envelope<ShadowDraftDiffResponse>> {
    const res = await this.shadowDrafts.getDiff(id);
    const base = ok(req, res);
    return {
      data: base.data,
      meta: base.meta,
    };
  }

  @Post(':id/review')
  @HttpCode(200)
  async review(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(reviewBody) body: ReviewShadowDraftRequest,
  ): Promise<Envelope<ProductShadowDraftDto>> {
    const res = await this.shadowDrafts.reviewDraft(id, actor, body, meta(req));
    const base = ok(req, res);
    return {
      data: base.data,
      meta: base.meta,
    };
  }
}
