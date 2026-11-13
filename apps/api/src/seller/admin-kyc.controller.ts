import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  kycReviewRequestSchema,
  type KycDocument,
  type KycDocumentStatus,
  type KycQueueItem,
  type KycReviewRequest,
} from '@shopnetic/contracts';
import { KycService } from './kyc.service.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { ok } from '../common/envelope.js';
import { requestMeta as meta } from '../common/request-meta.js';

const reviewBody = new ZodBodyPipe(kycReviewRequestSchema);

type Envelope<T> = {
  data: T;
  meta: {
    requestId: string;
    correlationId?: string;
    nextCursor?: string;
    total?: number;
  };
};

@Controller('admin/v1/kyc')
@UseGuards(StaffAuthGuard, PermissionGuard)
export class AdminKycController {
  constructor(private readonly kyc: KycService) {}

  @Get('queue')
  @RequirePermission(Permission.SELLER_APPROVE)
  async getQueue(
    @Req() req: Request,
    @Query('status') status?: KycDocumentStatus,
    @Query('cursor') cursor?: string,
    @Query('limit') limitRaw?: string,
  ): Promise<Envelope<KycQueueItem[]>> {
    const limit = limitRaw ? parseInt(limitRaw, 10) : undefined;
    const result = await this.kyc.listQueue({ status, cursor, limit });
    return ok(req, result.items, {
      ...meta(req),
      total: result.total,
      ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
    });
  }

  @Post('documents/:id/review')
  @RequirePermission(Permission.SELLER_APPROVE)
  async reviewDocument(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') documentId: string,
    @Body(reviewBody) body: KycReviewRequest,
  ): Promise<Envelope<KycDocument>> {
    const result = await this.kyc.reviewDocument(documentId, body, actor, meta(req));
    return ok(req, result, meta(req));
  }

  @Get('documents/:id/view-url')
  @RequirePermission(Permission.SELLER_APPROVE)
  async getViewUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') documentId: string,
  ): Promise<Envelope<{ viewUrl: string }>> {
    const result = await this.kyc.getViewUrl(documentId, actor);
    return ok(req, result, meta(req));
  }
}
