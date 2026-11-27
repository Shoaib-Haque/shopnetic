import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  createAnswerInputSchema,
  sellerReviewReplyInputSchema,
  type CreateAnswerInput,
  type SellerReviewReplyInput,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { QaService } from './qa.service.js';

const replyBody = new ZodBodyPipe(sellerReviewReplyInputSchema);
const answerBody = new ZodBodyPipe(createAnswerInputSchema);

@Controller('seller/v1/reviews')
@UseGuards(AuthGuard)
export class SellerReviewsController {
  constructor(private readonly qa: QaService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
  ) {
    const res = await this.qa.listSellerReviews(actor.accountId, {
      ...(status ? { status } : {}),
      ...(cursor ? { cursor } : {}),
    });
    return ok(req, res.items, { nextCursor: res.nextCursor });
  }

  @Post(':id/reply')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller:review-reply', limit: 20, windowSeconds: 60 })
  async reply(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(replyBody) body: SellerReviewReplyInput,
  ) {
    return ok(req, await this.qa.replyToReview(actor.accountId, id, body));
  }

  @Get('questions')
  async questions(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query('cursor') cursor?: string,
  ) {
    const res = await this.qa.listSellerQuestions(actor.accountId, {
      ...(cursor ? { cursor } : {}),
    });
    return ok(req, res.items, { nextCursor: res.nextCursor });
  }

  @Post('questions/:id/answer')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller:qa-answer', limit: 20, windowSeconds: 60 })
  async answer(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(answerBody) body: CreateAnswerInput,
  ) {
    return ok(req, await this.qa.createAnswer(actor.accountId, id, body, { asSeller: true }));
  }
}
