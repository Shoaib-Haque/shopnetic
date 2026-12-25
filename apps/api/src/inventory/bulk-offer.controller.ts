import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  dryRunImportRequestSchema,
  commitImportRequestSchema,
  bulkExportOffersQuerySchema,
  type BulkImportJob,
  type CommitImportRequest,
  type CommitImportResponse,
  type DryRunImportRequest,
  type DryRunImportResponse,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { BulkOfferService } from './bulk-offer.service.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { ok } from '../common/envelope.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { AppError } from '../common/app-error.js';
import { exportFormatOf, sendTableExport } from '../common/table-export.js';
import { assertMemberCan, ownSellerWhere } from '../seller/acting-seller.js';

const dryRunBody = new ZodBodyPipe(dryRunImportRequestSchema);
const commitBody = new ZodBodyPipe(commitImportRequestSchema);

type Envelope<T> = {
  data: T;
  meta: {
    requestId: string;
    correlationId?: string;
    nextCursor?: string;
    total?: number;
  };
};

@Controller('admin/v1/offers')
@UseGuards(StaffAuthGuard, PermissionGuard)
export class AdminBulkOffersController {
  constructor(
    private readonly bulkOffers: BulkOfferService,
    private readonly storage: StorageService,
  ) {}

  @Get('import/template')
  @RequirePermission(Permission.OFFER_MANAGE)
  async getTemplate(@Res() res: Response, @Query('sellerId') sellerId?: string): Promise<void> {
    const csv = await this.bulkOffers.getTemplate(sellerId);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="offers-import-template.csv"');
    res.send(csv);
  }

  @Post('import/upload-url')
  @RequirePermission(Permission.OFFER_MANAGE)
  @HttpCode(200)
  async getUploadUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() body: { fileName?: string },
  ): Promise<Envelope<{ uploadUrl: string; fileKey: string }>> {
    const fileName = body.fileName || 'offers-import.csv';
    const uploadRes = await this.storage.createUploadUrl({
      ownerType: 'import',
      ownerId: actor.accountId,
      fileName,
      contentType: 'text/csv',
      isPrivate: true,
    });
    return ok(req, { uploadUrl: uploadRes.uploadUrl, fileKey: uploadRes.fileKey });
  }

  @Post('import/dry-run')
  @RequirePermission(Permission.OFFER_MANAGE)
  @HttpCode(200)
  async dryRun(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(dryRunBody) body: DryRunImportRequest,
  ): Promise<Envelope<DryRunImportResponse>> {
    const res = await this.bulkOffers.dryRun(body.fileKey, actor, body.sellerId);
    return ok(req, res);
  }

  @Post('import/commit')
  @RequirePermission(Permission.OFFER_MANAGE)
  @HttpCode(202)
  async commit(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(commitBody) body: CommitImportRequest,
  ): Promise<Envelope<CommitImportResponse>> {
    const res = await this.bulkOffers.commit(body.fileKey, actor, body.sellerId, meta(req));
    return ok(req, res);
  }

  @Get('import/:jobId')
  @RequirePermission(Permission.OFFER_MANAGE)
  async getJob(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('jobId') jobId: string,
  ): Promise<Envelope<BulkImportJob>> {
    const job = await this.bulkOffers.getJob(jobId, actor);
    return ok(req, job);
  }

  @Get('export')
  @RequirePermission(Permission.OFFER_MANAGE)
  async export(
    @Res() res: Response,
    @CurrentActor() actor: Actor,
    @Query('sellerId') sellerId?: string,
    @Query('status') status?: string,
    @Query('format') format?: string,
    @Query('productId') productId?: string,
  ): Promise<void> {
    const raw: Record<string, unknown> = {};
    if (sellerId) raw.sellerId = sellerId;
    if (productId) raw.productId = productId;
    if (status) raw.status = status;
    const parsed = bulkExportOffersQuerySchema.parse(raw);
    const csv = await this.bulkOffers.exportOffers(parsed, actor);
    await sendTableExport(res, 'offers-export', exportFormatOf({ format }), (sink) => sink(csv));
  }
}

@Controller('seller/v1/offers')
@UseGuards(AuthGuard)
export class SellerBulkOffersController {
  constructor(
    private readonly bulkOffers: BulkOfferService,
    private readonly storage: StorageService,
    private readonly prisma: PrismaService,
  ) {}

  private async getApprovedSeller(actor: Actor) {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
    });
    if (!seller || seller.deletedAt || seller.status !== 'approved') {
      throw new AppError('SELLER_NOT_APPROVED', 403, {
        detail: 'Approved seller account required',
      });
    }
    assertMemberCan(actor, seller.id, Permission.SELLER_CATALOG_MANAGE);
    return seller;
  }

  @Get('import/template')
  async getTemplate(@CurrentActor() actor: Actor, @Res() res: Response): Promise<void> {
    const seller = await this.getApprovedSeller(actor);
    const csv = await this.bulkOffers.getTemplate(seller.id);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="my-offers-template.csv"');
    res.send(csv);
  }

  @Post('import/upload-url')
  @HttpCode(200)
  async getUploadUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() body: { fileName?: string },
  ): Promise<Envelope<{ uploadUrl: string; fileKey: string }>> {
    const seller = await this.getApprovedSeller(actor);
    const fileName = body.fileName || 'offers-import.csv';
    const uploadRes = await this.storage.createUploadUrl({
      ownerType: 'import',
      ownerId: seller.id,
      fileName,
      contentType: 'text/csv',
      isPrivate: true,
    });
    return ok(req, { uploadUrl: uploadRes.uploadUrl, fileKey: uploadRes.fileKey });
  }

  @Post('import/dry-run')
  @HttpCode(200)
  async dryRun(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(dryRunBody) body: DryRunImportRequest,
  ): Promise<Envelope<DryRunImportResponse>> {
    const seller = await this.getApprovedSeller(actor);
    const res = await this.bulkOffers.dryRun(body.fileKey, actor, seller.id);
    return ok(req, res);
  }

  @Post('import/commit')
  @HttpCode(202)
  async commit(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(commitBody) body: CommitImportRequest,
  ): Promise<Envelope<CommitImportResponse>> {
    const seller = await this.getApprovedSeller(actor);
    const res = await this.bulkOffers.commit(body.fileKey, actor, seller.id, meta(req));
    return ok(req, res);
  }

  @Get('import/:jobId')
  async getJob(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('jobId') jobId: string,
  ): Promise<Envelope<BulkImportJob>> {
    await this.getApprovedSeller(actor);
    const job = await this.bulkOffers.getJob(jobId, actor);
    return ok(req, job);
  }

  @Get('export')
  async export(
    @Res() res: Response,
    @CurrentActor() actor: Actor,
    @Query('status') status?: string,
    @Query('format') format?: string,
  ): Promise<void> {
    const seller = await this.getApprovedSeller(actor);
    const raw: Record<string, unknown> = { sellerId: seller.id };
    if (status) raw.status = status;
    const parsed = bulkExportOffersQuerySchema.parse(raw);
    const csv = await this.bulkOffers.exportOffers(parsed, actor);
    await sendTableExport(res, 'my-offers', exportFormatOf({ format }), (sink) => sink(csv));
  }
}
