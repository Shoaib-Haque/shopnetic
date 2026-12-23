import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  recoCompareQuerySchema,
  recoRailsQuerySchema,
  recoEventBatchSchema,
  type RecoCompareResponse,
  type RecoRailsResponse,
  recoSettingsSchema,
  type RecoClearHistoryResult,
  type RecoSettings,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { JwksService } from '../crypto/jwks.service.js';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { RecoService, type IngestResult } from './reco.service.js';
import { RecoRailsService } from './reco-rails.service.js';

/** The storefront BFF sends the `sn_vid` cookie value in this header (RC-T12). */
export const VISITOR_HEADER = 'x-visitor-token';

/** 43 base64url characters for 32 random bytes; anything else is not ours. */
const VISITOR_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

/** The cookie value when the browser has a good one; rails work without it (no history). */
function optionalVisitorToken(req: Request): string | null {
  const raw = req.headers[VISITOR_HEADER];
  return typeof raw === 'string' && VISITOR_TOKEN_RE.test(raw) ? raw : null;
}

function visitorToken(req: Request): string {
  const raw = req.headers[VISITOR_HEADER];
  if (typeof raw !== 'string' || !VISITOR_TOKEN_RE.test(raw)) {
    throw new AppError('VALIDATION_ERROR', 400, { detail: `missing or bad ${VISITOR_HEADER}` });
  }
  return raw;
}

/** plan/52: capture, the buyer's "Personalised suggestions" switch (RC0), rails and compare (RC2). */
@Controller('reco/v1')
export class RecoController {
  constructor(
    private readonly reco: RecoService,
    private readonly rails: RecoRailsService,
    private readonly jwks: JwksService,
  ) {}

  /**
   * RC-T22: the rails of one page, in display order, with their cards. Guest or buyer; a bad or
   * expired token counts as a guest. Never cached by the browser or a shared cache (RC-T26).
   */
  @Get('rails')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'reco:rails', limit: 300, windowSeconds: 60 })
  async getRails(
    @Req() req: Request,
    @Query() raw: Record<string, unknown>,
  ): Promise<{ data: RecoRailsResponse; meta: { requestId: string } }> {
    const query = recoRailsQuerySchema.parse(raw);
    const accountId = await this.optionalAccount(req);
    return ok(
      req,
      await this.rails.rails(query, { visitorToken: optionalVisitorToken(req), accountId }),
    );
  }

  /** RC-T27: "Compare with similar items"; delivery days need the signed-in buyer's address. */
  @Get('compare')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'reco:compare', limit: 120, windowSeconds: 60 })
  async compare(
    @Req() req: Request,
    @Query() raw: Record<string, unknown>,
  ): Promise<{ data: RecoCompareResponse; meta: { requestId: string } }> {
    const { productId } = recoCompareQuerySchema.parse(raw);
    return ok(req, await this.rails.compare(productId, await this.optionalAccount(req)));
  }

  /**
   * RC-T12: a batch from the browser, guest or signed in. A bad or expired token counts as a
   * guest: a beacon must never fail because the access token ran out.
   */
  @Post('events')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'reco:events', limit: 120, windowSeconds: 60 })
  async events(
    @Req() req: Request,
    @Body() body: unknown,
  ): Promise<{ data: IngestResult; meta: { requestId: string } }> {
    const token = visitorToken(req);
    const { events } = recoEventBatchSchema.parse(body);
    const accountId = await this.optionalAccount(req);
    const ua = req.headers['user-agent'];
    return ok(
      req,
      await this.reco.ingest(events, { visitorToken: token, accountId, userAgent: ua }),
    );
  }

  /** RC-T14: called by the BFF right after sign-in. */
  @Post('visitor/link')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(AuthGuard)
  async link(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: { rotate: boolean }; meta: { requestId: string } }> {
    return ok(req, await this.reco.link(visitorToken(req), actor.accountId));
  }

  /** RC-P4, guest: this browser's switch. */
  @Get('visitor/settings')
  @Header('Cache-Control', 'no-store')
  async visitorSettings(
    @Req() req: Request,
  ): Promise<{ data: RecoSettings; meta: { requestId: string } }> {
    return ok(req, await this.reco.getVisitorSettings(visitorToken(req)));
  }

  @Put('visitor/settings')
  @Header('Cache-Control', 'no-store')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'reco:settings', limit: 20, windowSeconds: 60 })
  async setVisitorSettings(
    @Req() req: Request,
    @Body() body: unknown,
  ): Promise<{ data: RecoSettings; meta: { requestId: string } }> {
    const settings = recoSettingsSchema.parse(body);
    return ok(req, await this.reco.setVisitorSettings(visitorToken(req), settings));
  }

  @Get('me/settings')
  @Header('Cache-Control', 'no-store')
  @UseGuards(AuthGuard)
  async settings(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: RecoSettings; meta: { requestId: string } }> {
    return ok(req, await this.reco.getAccountSettings(actor.accountId));
  }

  @Put('me/settings')
  @Header('Cache-Control', 'no-store')
  @UseGuards(AuthGuard, RateLimitGuard)
  @RateLimit({ name: 'reco:settings', limit: 20, windowSeconds: 60 })
  async setSettings(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() body: unknown,
  ): Promise<{ data: RecoSettings; meta: { requestId: string } }> {
    const settings = recoSettingsSchema.parse(body);
    return ok(req, await this.reco.setAccountSettings(actor.accountId, settings));
  }

  /** RC-T14 "Clear my history". */
  @Post('me/history/clear')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(AuthGuard, RateLimitGuard)
  @RateLimit({ name: 'reco:clear', limit: 10, windowSeconds: 60 })
  async clear(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: RecoClearHistoryResult; meta: { requestId: string } }> {
    return ok(req, await this.reco.clearAccountHistory(actor.accountId));
  }

  private async optionalAccount(req: Request): Promise<string | null> {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) return null;
    try {
      const claims = await this.jwks.verifyAccessToken(header.slice(7).trim(), STOREFRONT_AUDIENCE);
      return claims.accountId;
    } catch {
      return null;
    }
  }
}
