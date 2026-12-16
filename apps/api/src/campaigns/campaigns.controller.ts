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
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  adminCampaignListQuerySchema,
  adminCampaignResultsExportQuerySchema,
  adminCampaignResultsQuerySchema,
  campaignAcceptBodySchema,
  campaignBannerUploadUrlRequestSchema,
  campaignCreateBodySchema,
  campaignDecideBodySchema,
  campaignEntriesBodySchema,
  campaignEntryListQuerySchema,
  campaignOfferQuerySchema,
  campaignReasonBodySchema,
  campaignUpdateBodySchema,
  campaignVersionBodySchema,
  sellerCampaignListQuerySchema,
  sellerCampaignResultsQuerySchema,
  type AdminCampaignListQuery,
  type AdminCampaignResultsExportQuery,
  type AdminCampaignResultsQuery,
  type CampaignAcceptBody,
  type CampaignBannerUploadUrlRequest,
  type CampaignCreateBody,
  type CampaignDecideBody,
  type CampaignEntriesBody,
  type CampaignEntryListQuery,
  type CampaignOfferQuery,
  type CampaignReasonBody,
  type CampaignUpdateBody,
  type CampaignVersionBody,
  type SellerCampaignListQuery,
  type SellerCampaignResultsQuery,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { StorageService } from '../storage/storage.service.js';
import { CampaignEntriesService } from './campaign-entries.service.js';
import { CampaignResultsService } from './campaign-results.service.js';
import { CampaignsService } from './campaigns.service.js';

const adminListQuery = new ZodBodyPipe(adminCampaignListQuerySchema);
const adminResultsQuery = new ZodBodyPipe(adminCampaignResultsQuerySchema);
const adminResultsExportQuery = new ZodBodyPipe(adminCampaignResultsExportQuerySchema);
const sellerListQuery = new ZodBodyPipe(sellerCampaignListQuerySchema);
const sellerResultsQuery = new ZodBodyPipe(sellerCampaignResultsQuerySchema);
const entryListQuery = new ZodBodyPipe(campaignEntryListQuerySchema);
const offerQuery = new ZodBodyPipe(campaignOfferQuerySchema);
const createBody = new ZodBodyPipe(campaignCreateBodySchema);
const updateBody = new ZodBodyPipe(campaignUpdateBodySchema);
const versionBody = new ZodBodyPipe(campaignVersionBodySchema);
const reasonBody = new ZodBodyPipe(campaignReasonBodySchema);
const entriesBody = new ZodBodyPipe(campaignEntriesBodySchema);
const decideBody = new ZodBodyPipe(campaignDecideBodySchema);
const acceptBody = new ZodBodyPipe(campaignAcceptBodySchema);
const bannerUploadBody = new ZodBodyPipe(campaignBannerUploadUrlRequestSchema);
const idPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'Campaign not found' }),
});

/** plan/49 CM-T13: platform campaigns and their applications. */
@Controller('admin/v1/campaigns')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.CAMPAIGN_MANAGE)
export class AdminCampaignsController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly entries: CampaignEntriesService,
    private readonly results: CampaignResultsService,
    private readonly storage: StorageService,
  ) {}

  @Post('banner-upload-url')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:campaign-banner-upload', limit: 30, windowSeconds: 60 })
  async bannerUploadUrl(
    @Req() req: Request,
    @Body(bannerUploadBody) body: CampaignBannerUploadUrlRequest,
  ) {
    return ok(req, await this.storage.createCampaignBannerUploadUrl(body));
  }

  @Get()
  async list(@Req() req: Request, @Query(adminListQuery) query: AdminCampaignListQuery) {
    const page = await this.campaigns.list(query);
    return ok(req, page.data, page.meta);
  }

  @Post()
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(createBody) body: CampaignCreateBody,
  ) {
    return ok(req, await this.campaigns.create(actor, body, requestMeta(req)));
  }

  @Post('entries/:entryId/remove')
  @HttpCode(200)
  async remove(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('entryId', idPipe) entryId: string,
    @Body(reasonBody) body: CampaignReasonBody,
  ) {
    await this.entries.remove(actor, entryId, body, requestMeta(req));
    return ok(req, { id: entryId });
  }

  @Get(':id')
  async get(@Req() req: Request, @Param('id', idPipe) id: string) {
    return ok(req, await this.campaigns.get(id));
  }

  @Put(':id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(updateBody) body: CampaignUpdateBody,
  ) {
    return ok(req, await this.campaigns.update(actor, id, body, requestMeta(req)));
  }

  @Post(':id/open')
  @HttpCode(200)
  async open(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(versionBody) body: CampaignVersionBody,
  ) {
    return ok(req, await this.campaigns.open(actor, id, body, requestMeta(req)));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(reasonBody) body: CampaignReasonBody,
  ) {
    return ok(req, await this.campaigns.cancel(actor, id, body, requestMeta(req)));
  }

  @Get(':id/entries')
  async listEntries(
    @Req() req: Request,
    @Param('id', idPipe) id: string,
    @Query(entryListQuery) query: CampaignEntryListQuery,
  ) {
    const page = await this.entries.entriesForAdmin(id, query);
    return ok(req, page.data, page.meta);
  }

  /** Offers admin can invite. */
  @Get(':id/offers')
  async listOffers(
    @Req() req: Request,
    @Param('id', idPipe) id: string,
    @Query(offerQuery) query: CampaignOfferQuery,
  ) {
    const page = await this.entries.offersForAdmin(id, query);
    return ok(req, page.data, page.meta);
  }

  @Post(':id/invitations')
  async invite(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(entriesBody) body: CampaignEntriesBody,
  ) {
    return ok(req, await this.entries.invite(actor, id, body, requestMeta(req)));
  }

  @Post(':id/decide')
  @HttpCode(200)
  async decide(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(decideBody) body: CampaignDecideBody,
  ) {
    return ok(req, await this.entries.decide(actor, id, body, requestMeta(req)));
  }

  @Get(':id/results')
  async getResults(
    @Req() req: Request,
    @Param('id', idPipe) id: string,
    @Query(adminResultsQuery) query: AdminCampaignResultsQuery,
  ) {
    return ok(req, await this.results.getForAdmin(id, query));
  }

  @Get(':id/results/export')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'campaigns:results-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async exportResults(
    @Param('id', idPipe) id: string,
    @Query(adminResultsExportQuery) query: AdminCampaignResultsExportQuery,
    @Res() res: Response,
  ): Promise<void> {
    const { filename, csv } = await this.results.exportCsvForAdmin(id, query.view);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(csv);
  }
}

/**
 * plan/49 CM-T15: a shop's side of platform campaigns. A shop's grant is scoped to that shop, so the
 * service checks `seller:campaigns:join` once it knows which shop the account has.
 */
@Controller('seller/v1/campaigns')
@UseGuards(AuthGuard)
export class SellerCampaignsController {
  constructor(
    private readonly entries: CampaignEntriesService,
    private readonly results: CampaignResultsService,
  ) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(sellerListQuery) query: SellerCampaignListQuery,
  ) {
    const page = await this.entries.listForSeller(actor, query);
    return ok(req, page.data, page.meta);
  }

  @Post('entries/:entryId/accept')
  @HttpCode(200)
  async accept(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('entryId', idPipe) entryId: string,
    @Body(acceptBody) body: CampaignAcceptBody,
  ) {
    await this.entries.accept(actor, entryId, body);
    return ok(req, { id: entryId });
  }

  @Post('entries/:entryId/withdraw')
  @HttpCode(200)
  async withdraw(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('entryId', idPipe) entryId: string,
    @Body(versionBody) body: CampaignVersionBody,
  ) {
    await this.entries.withdraw(actor, entryId, body);
    return ok(req, { id: entryId });
  }

  @Get(':id')
  async get(@Req() req: Request, @CurrentActor() actor: Actor, @Param('id', idPipe) id: string) {
    return ok(req, await this.entries.getForSeller(actor, id));
  }

  @Get(':id/entries')
  async listEntries(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Query(entryListQuery) query: CampaignEntryListQuery,
  ) {
    const page = await this.entries.entriesForSeller(actor, id, query);
    return ok(req, page.data, page.meta);
  }

  @Get(':id/offers')
  async listOffers(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Query(offerQuery) query: CampaignOfferQuery,
  ) {
    const page = await this.entries.offersForSeller(actor, id, query);
    return ok(req, page.data, page.meta);
  }

  @Post(':id/entries')
  async apply(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(entriesBody) body: CampaignEntriesBody,
  ) {
    return ok(req, await this.entries.apply(actor, id, body));
  }

  @Get(':id/results')
  async getResults(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Query(sellerResultsQuery) query: SellerCampaignResultsQuery,
  ) {
    return ok(req, await this.results.getForSeller(actor, id, query));
  }

  @Get(':id/results/export')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'campaigns:results-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async exportResults(
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Res() res: Response,
  ): Promise<void> {
    const { filename, csv } = await this.results.exportCsvForSeller(actor, id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(csv);
  }
}
