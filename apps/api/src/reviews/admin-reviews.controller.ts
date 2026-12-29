import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import { moderateReviewInputSchema, type ModerateReviewInput } from '@shopnetic/contracts';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { QaService } from './qa.service.js';
import { ReviewsService } from './reviews.service.js';

const moderateBody = new ZodBodyPipe(moderateReviewInputSchema);

@Controller('admin/v1/reviews')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.REVIEW_MODERATE)
export class AdminReviewsController {
  constructor(
    private readonly reviews: ReviewsService,
    private readonly qa: QaService,
  ) {}

  /** Questions and answers the text check held back. */
  @Get('held-qa')
  async listHeldQa(
    @Req() req: Request,
    @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string,
  ) {
    const res = await this.qa.listHeld({ ...(cursor ? { cursor } : {}) });
    return ok(req, res.items, { nextCursor: res.nextCursor });
  }

  @Post('held-qa/questions/:id/moderate')
  @HttpCode(200)
  async moderateQuestion(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(moderateBody) body: ModerateReviewInput,
  ) {
    return ok(
      req,
      await this.qa.moderateHeld(actor.accountId, 'question', id, body, requestMeta(req)),
    );
  }

  @Post('held-qa/answers/:id/moderate')
  @HttpCode(200)
  async moderateAnswer(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(moderateBody) body: ModerateReviewInput,
  ) {
    return ok(
      req,
      await this.qa.moderateHeld(actor.accountId, 'answer', id, body, requestMeta(req)),
    );
  }

  @Get()
  async list(
    @Req() req: Request,
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    const res = await this.reviews.listAdminReviews({
      ...(status ? { status } : {}),
      ...(cursor ? { cursor } : {}),
      ...(limit ? { limit } : {}),
    });
    return ok(req, res.items, { nextCursor: res.nextCursor });
  }

  @Post(':id/moderate')
  async moderate(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(moderateBody) body: ModerateReviewInput,
  ) {
    const correlationId = req.header('x-correlation-id');
    return ok(
      req,
      await this.reviews.moderateReview(actor.accountId, id, body, {
        ...(req.ip ? { ip: req.ip } : {}),
        ...(correlationId ? { correlationId } : {}),
      }),
    );
  }
}
