import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ReportsDisputesService } from './reports-disputes.service.js';

@Controller('seller/v1/disputes')
@UseGuards(AuthGuard)
export class SellerDisputesController {
  constructor(private readonly service: ReportsDisputesService) {}

  @Get()
  async list(@Req() req: Request, @CurrentActor() actor: Actor) {
    return ok(req, await this.service.listSellerDisputes(actor.accountId));
  }

  @Post(':id/respond')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller:dispute-respond', limit: 20, windowSeconds: 60 })
  async respond(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return ok(req, await this.service.respondToDispute(actor.accountId, id, body));
  }
}
