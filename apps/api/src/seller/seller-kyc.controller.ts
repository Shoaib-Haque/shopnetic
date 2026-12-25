import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { type Actor } from '@shopnetic/auth';
import {
  kycSubmitRequestSchema,
  kycUploadUrlRequestSchema,
  type KycDocument,
  type KycStatus,
  type KycSubmitRequest,
  type KycUploadUrlRequest,
  type KycUploadUrlResponse,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { KycService } from './kyc.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { ok } from '../common/envelope.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { AppError } from '../common/app-error.js';
import { assertSellerOwner } from './acting-seller.js';

const uploadUrlBody = new ZodBodyPipe(kycUploadUrlRequestSchema);
const submitDocBody = new ZodBodyPipe(kycSubmitRequestSchema);

type Envelope<T> = {
  data: T;
  meta: {
    requestId: string;
    correlationId?: string;
    nextCursor?: string;
    total?: number;
  };
};

@Controller('seller/v1/kyc')
@UseGuards(AuthGuard, PermissionGuard)
export class SellerKycController {
  constructor(
    private readonly kyc: KycService,
    private readonly prisma: PrismaService,
  ) {}

  /** The owner's shop: identity papers are not shared with members (SD-D3). */
  private async resolveSellerId(actor: Actor): Promise<string> {
    assertSellerOwner(actor);
    const seller = await this.prisma.seller.findUnique({
      where: { accountId: actor.accountId },
    });
    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'Seller account not found' });
    }
    return seller.id;
  }

  @Get()
  async getMyKyc(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<Envelope<{ kycStatus: KycStatus; documents: KycDocument[] }>> {
    const sellerId = await this.resolveSellerId(actor);
    const result = await this.kyc.getSellerKyc(sellerId);
    return ok(req, result, meta(req));
  }

  @Post('upload-url')
  async requestUploadUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(uploadUrlBody) body: KycUploadUrlRequest,
  ): Promise<Envelope<KycUploadUrlResponse>> {
    const sellerId = await this.resolveSellerId(actor);
    const result = await this.kyc.createUploadUrl(sellerId, body);
    return ok(req, result, meta(req));
  }

  @Post('documents')
  async submitDocument(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(submitDocBody) body: KycSubmitRequest,
  ): Promise<Envelope<KycDocument>> {
    const sellerId = await this.resolveSellerId(actor);
    const result = await this.kyc.submitDocument(sellerId, body, actor, meta(req));
    return ok(req, result, meta(req));
  }

  @Get('documents/:id/view-url')
  async getViewUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') documentId: string,
  ): Promise<Envelope<{ viewUrl: string }>> {
    const result = await this.kyc.getViewUrl(documentId, actor);
    return ok(req, result, meta(req));
  }
}
