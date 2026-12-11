import {
  Body,
  Controller,
  Get,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission } from '@shopnetic/auth';
import type { Actor } from '@shopnetic/auth';
import { z } from 'zod';
import {
  createAnswerInputSchema,
  createQuestionInputSchema,
  createReviewInputSchema,
  reviewVoteInputSchema,
  updateReviewInputSchema,
  type CreateAnswerInput,
  type CreateQuestionInput,
  type CreateReviewInput,
  type ReviewVoteInput,
  type UpdateReviewInput,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { BuyerActiveGuard } from '../auth/buyer-active.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { JwksService } from '../crypto/jwks.service.js';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { QaService } from './qa.service.js';
import { ReviewsService } from './reviews.service.js';

const uploadUrlBodySchema = z.object({
  fileName: z.string().min(1).max(160),
  contentType: z.string().min(1).max(80),
  purpose: z.enum(['review', 'return']).default('review'),
});
const uploadUrlBody = new ZodBodyPipe(uploadUrlBodySchema);
const createReviewBody = new ZodBodyPipe(createReviewInputSchema);
const updateReviewBody = new ZodBodyPipe(updateReviewInputSchema);
const reviewVoteBody = new ZodBodyPipe(reviewVoteInputSchema);
const createQuestionBody = new ZodBodyPipe(createQuestionInputSchema);
const createAnswerBody = new ZodBodyPipe(createAnswerInputSchema);

@Controller('reviews/v1')
export class ReviewsController {
  constructor(
    private readonly reviews: ReviewsService,
    @Optional() private readonly qa?: QaService,
    @Optional() private readonly jwks?: JwksService,
  ) {}

  @Get('products/:productId')
  async listForProduct(
    @Req() req: Request,
    @Param('productId') productId: string,
    @Query('sort') sort?: string,
    @Query('rating') rating?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    let viewerAccountId: string | undefined;
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (token && this.jwks) {
      try {
        ({ accountId: viewerAccountId } = await this.jwks.verifyAccessToken(
          token,
          STOREFRONT_AUDIENCE,
        ));
      } catch {
        // Optional auth on public PDP review listing.
      }
    }

    const res = await this.reviews.listProductReviews(
      productId,
      {
        ...(sort ? { sort } : {}),
        ...(rating ? { rating } : {}),
        ...(cursor ? { cursor } : {}),
        ...(limit ? { limit } : {}),
      },
      viewerAccountId,
    );
    return ok(req, res, { nextCursor: res.nextCursor });
  }

  @Get('eligibility')
  @UseGuards(AuthGuard)
  async eligibility(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query('productId') productId?: string,
  ) {
    if (!productId) {
      throw AppError.validation(
        [{ field: 'productId', rule: 'required', message: 'errors.field.required' }],
        'productId is required',
      );
    }
    return ok(req, await this.reviews.getEligibility(actor.accountId, productId));
  }

  @Post('upload-url')
  @UseGuards(AuthGuard, BuyerActiveGuard, RateLimitGuard)
  @RateLimit({ name: 'review:upload-url', limit: 20, windowSeconds: 60 })
  async uploadUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(uploadUrlBody) body: z.infer<typeof uploadUrlBodySchema>,
  ) {
    return ok(
      req,
      await this.reviews.createUploadUrl(
        actor.accountId,
        body.fileName,
        body.contentType,
        body.purpose,
      ),
    );
  }

  @Post('reviews')
  @UseGuards(AuthGuard, BuyerActiveGuard, PermissionGuard, RateLimitGuard)
  @RequirePermission(Permission.REVIEW_WRITE)
  @RateLimit({ name: 'review:create', limit: 10, windowSeconds: 60 })
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(createReviewBody) body: CreateReviewInput,
  ) {
    return ok(req, await this.reviews.createReview(actor.accountId, body));
  }

  @Patch('reviews/:id')
  @UseGuards(AuthGuard, BuyerActiveGuard, PermissionGuard, RateLimitGuard)
  @RequirePermission(Permission.REVIEW_WRITE)
  @RateLimit({ name: 'review:update', limit: 15, windowSeconds: 60 })
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(updateReviewBody) body: UpdateReviewInput,
  ) {
    return ok(req, await this.reviews.updateReview(actor.accountId, id, body));
  }

  @Post('reviews/:id/vote')
  @UseGuards(AuthGuard, BuyerActiveGuard, RateLimitGuard)
  @RateLimit({ name: 'review:vote', limit: 40, windowSeconds: 60 })
  async vote(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(reviewVoteBody) body: ReviewVoteInput,
  ) {
    return ok(req, await this.reviews.voteReview(actor.accountId, id, body));
  }

  @Get('products/:productId/questions')
  async listQuestions(
    @Req() req: Request,
    @Param('productId') productId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    if (!this.qa) return ok(req, { items: [], nextCursor: null }, { nextCursor: null });
    const res = await this.qa.listProductQuestions(productId, {
      ...(cursor ? { cursor } : {}),
      ...(limit ? { limit } : {}),
    });
    return ok(req, res, { nextCursor: res.nextCursor });
  }

  @Post('questions')
  @UseGuards(AuthGuard, BuyerActiveGuard, RateLimitGuard)
  @RateLimit({ name: 'review:question', limit: 15, windowSeconds: 60 })
  async createQuestion(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(createQuestionBody) body: CreateQuestionInput,
  ) {
    if (!this.qa) throw new AppError('NOT_FOUND', 404);
    return ok(req, await this.qa.createQuestion(actor.accountId, body));
  }

  @Post('questions/:id/answers')
  @UseGuards(AuthGuard, BuyerActiveGuard, RateLimitGuard)
  @RateLimit({ name: 'review:answer', limit: 20, windowSeconds: 60 })
  async createAnswer(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(createAnswerBody) body: CreateAnswerInput,
  ) {
    if (!this.qa) throw new AppError('NOT_FOUND', 404);
    return ok(req, await this.qa.createAnswer(actor.accountId, id, body));
  }
}
