import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  createDisputeInputSchema,
  createMisinformationReportInputSchema,
  type CreateDisputeInput,
  type CreateMisinformationReportInput,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { BuyerActiveGuard } from '../auth/buyer-active.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { ReportsDisputesService } from './reports-disputes.service.js';

const createReportBody = new ZodBodyPipe(createMisinformationReportInputSchema);
const createDisputeBody = new ZodBodyPipe(createDisputeInputSchema);

@Controller('reviews/v1')
@UseGuards(AuthGuard)
export class ReportsDisputesController {
  constructor(private readonly service: ReportsDisputesService) {}

  @Post('reports')
  @UseGuards(BuyerActiveGuard, RateLimitGuard)
  @RateLimit({ name: 'review:report', limit: 15, windowSeconds: 60 })
  async createReport(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(createReportBody) body: CreateMisinformationReportInput,
  ) {
    return ok(req, await this.service.createReport(actor.accountId, body));
  }

  @Get('disputes/mine')
  async myDisputes(@Req() req: Request, @CurrentActor() actor: Actor) {
    return ok(req, await this.service.listBuyerDisputes(actor.accountId));
  }

  @Post('disputes')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'review:dispute-open', limit: 10, windowSeconds: 60 })
  async openDispute(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(createDisputeBody) body: CreateDisputeInput,
  ) {
    return ok(req, await this.service.createDispute(actor.accountId, body));
  }

  @Post('disputes/:id/withdraw')
  async withdraw(@Req() req: Request, @CurrentActor() actor: Actor, @Param('id') id: string) {
    return ok(req, await this.service.withdrawDispute(actor.accountId, id));
  }
}
