import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import { postDisputeMessageInputSchema, type PostDisputeMessageInput } from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { ReportsDisputesService } from './reports-disputes.service.js';

const respondDisputeBody = new ZodBodyPipe(postDisputeMessageInputSchema);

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
    @Body(respondDisputeBody) body: PostDisputeMessageInput,
  ) {
    return ok(req, await this.service.respondToDispute(actor.accountId, id, body));
  }
}
