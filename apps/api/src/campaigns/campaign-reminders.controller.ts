import { Controller, Delete, Get, Param, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import type { CampaignReminderState } from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { BuyerActiveGuard } from '../auth/buyer-active.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { CampaignRemindersService } from './campaign-reminders.service.js';

/** plan/49 CM-T35: buyer campaign reminders ("Remind me" on scheduled landing page). */
@Controller('promotions/v1/me/campaign-reminders')
@UseGuards(AuthGuard)
export class CampaignRemindersController {
  constructor(private readonly reminders: CampaignRemindersService) {}

  @Get(':slug')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'campaign-reminder:read', limit: 60, windowSeconds: 60, keyBy: 'actor' })
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('slug') slug: string,
  ): Promise<{ data: CampaignReminderState; meta: { requestId: string } }> {
    return ok(req, await this.reminders.get(actor.accountId, slug));
  }

  @Put(':slug')
  @UseGuards(BuyerActiveGuard, RateLimitGuard)
  @RateLimit({ name: 'campaign-reminder:mutate', limit: 30, windowSeconds: 60, keyBy: 'actor' })
  async set(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('slug') slug: string,
  ): Promise<{ data: CampaignReminderState; meta: { requestId: string } }> {
    return ok(req, await this.reminders.set(actor.accountId, slug));
  }

  @Delete(':slug')
  @UseGuards(BuyerActiveGuard, RateLimitGuard)
  @RateLimit({ name: 'campaign-reminder:mutate', limit: 30, windowSeconds: 60, keyBy: 'actor' })
  async remove(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('slug') slug: string,
  ): Promise<{ data: CampaignReminderState; meta: { requestId: string } }> {
    return ok(req, await this.reminders.remove(actor.accountId, slug));
  }
}
