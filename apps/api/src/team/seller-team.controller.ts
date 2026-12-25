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
import type { Actor } from '@shopnetic/auth';
import {
  sellerTeamActivityQuerySchema,
  sellerTeamInviteRequestSchema,
  sellerTeamInviteTokenRequestSchema,
  sellerTeamMemberUpdateRequestSchema,
  type SellerTeam,
  type SellerTeamActivity,
  type SellerTeamInvitePreview,
  type SellerTeamInviteRequest,
  type SellerTeamInviteTokenRequest,
  type SellerTeamMemberUpdateRequest,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { SellerTeamService } from './seller-team.service.js';

const inviteBody = new ZodBodyPipe(sellerTeamInviteRequestSchema);
const updateBody = new ZodBodyPipe(sellerTeamMemberUpdateRequestSchema);
const tokenBody = new ZodBodyPipe(sellerTeamInviteTokenRequestSchema);

type Envelope<T> = { data: T; meta: { requestId: string } };

/** plan/53 SD5: the owner's team. The service refuses members (`SELLER_OWNER_ONLY`). */
@Controller('seller/v1/team')
@UseGuards(AuthGuard)
export class SellerTeamController {
  constructor(private readonly team: SellerTeamService) {}

  @Get()
  async list(@Req() req: Request, @CurrentActor() actor: Actor): Promise<Envelope<SellerTeam>> {
    return ok(req, await this.team.list(actor));
  }

  @Get('activity')
  async activity(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() raw: unknown,
  ): Promise<{
    data: SellerTeamActivity[];
    meta: { requestId: string; nextCursor: string | null };
  }> {
    const res = await this.team.activity(actor, sellerTeamActivityQuerySchema.parse(raw));
    return ok(req, res.items, { nextCursor: res.nextCursor });
  }

  @Post('invites')
  @HttpCode(201)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller-team-invite', limit: 20, windowSeconds: 3600, keyBy: 'actor' })
  async invite(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(inviteBody) body: SellerTeamInviteRequest,
  ): Promise<Envelope<SellerTeam>> {
    return ok(req, await this.team.invite(actor, body, requestMeta(req)));
  }

  @Post('invites/:id/resend')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller-team-invite', limit: 20, windowSeconds: 3600, keyBy: 'actor' })
  async resend(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<Envelope<SellerTeam>> {
    return ok(req, await this.team.resendInvite(actor, id, requestMeta(req)));
  }

  @Delete('invites/:id')
  async cancel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<Envelope<SellerTeam>> {
    return ok(req, await this.team.cancelInvite(actor, id, requestMeta(req)));
  }

  @Patch('members/:id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(updateBody) body: SellerTeamMemberUpdateRequest,
  ): Promise<Envelope<SellerTeam>> {
    return ok(req, await this.team.updateMember(actor, id, body, requestMeta(req)));
  }

  @Delete('members/:id')
  async remove(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<Envelope<SellerTeam>> {
    return ok(req, await this.team.removeMember(actor, id, requestMeta(req)));
  }
}

/** The invited person: a preview by link before signing in, then accept while signed in. */
@Controller('seller/v1/team-invites')
export class SellerTeamInviteController {
  constructor(private readonly team: SellerTeamService) {}

  @Post('preview')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller-team-preview', limit: 30, windowSeconds: 900 })
  async preview(
    @Req() req: Request,
    @Body(tokenBody) body: SellerTeamInviteTokenRequest,
  ): Promise<Envelope<SellerTeamInvitePreview>> {
    return ok(req, await this.team.preview(body.token));
  }

  @Post('accept')
  @HttpCode(200)
  @UseGuards(AuthGuard, RateLimitGuard)
  @RateLimit({ name: 'seller-team-accept', limit: 20, windowSeconds: 900, keyBy: 'actor' })
  async accept(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(tokenBody) body: SellerTeamInviteTokenRequest,
  ): Promise<Envelope<{ sellerId: string }>> {
    return ok(req, await this.team.accept(actor, body.token, requestMeta(req)));
  }
}
