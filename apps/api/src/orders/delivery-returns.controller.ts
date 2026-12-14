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
import {
  attemptReturnFailedRequestSchema,
  collectReturnRequestSchema,
  deliveryReturnListQuerySchema,
  type AttemptReturnFailedRequest,
  type CollectReturnRequest,
  type DeliveryReturn,
  type DeliveryReturnListQuery,
  type DeliveryReturnPage,
} from '@shopnetic/contracts';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { DeliveryReturnsService } from './delivery-returns.service.js';

const listQuery = new ZodBodyPipe(deliveryReturnListQuerySchema);
const collectBody = new ZodBodyPipe(collectReturnRequestSchema);
const attemptBody = new ZodBodyPipe(attemptReturnFailedRequestSchema);
const returnIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' }),
});

@Controller('delivery/v1/returns')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.ORDER_DELIVER)
export class DeliveryReturnsController {
  constructor(private readonly returns: DeliveryReturnsService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(listQuery) query: DeliveryReturnListQuery,
  ): Promise<{
    data: DeliveryReturn[];
    meta: { requestId: string; nextCursor: string | null; counts: DeliveryReturnPage['counts'] };
  }> {
    const page = await this.returns.list(actor, query);
    return ok(req, page.data, { nextCursor: page.nextCursor, counts: page.counts });
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', returnIdPipe) id: string,
  ) {
    return ok(req, await this.returns.get(actor, id));
  }

  @Post(':id/take')
  @HttpCode(200)
  async take(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', returnIdPipe) id: string,
  ) {
    return ok(req, await this.returns.take(actor, id, meta(req)));
  }

  @Post(':id/release')
  @HttpCode(204)
  async release(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', returnIdPipe) id: string,
  ): Promise<void> {
    await this.returns.release(actor, id, meta(req));
  }

  @Post(':id/attempt-failed')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'delivery:return-attempt', limit: 60, windowSeconds: 60 })
  async attemptFailed(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', returnIdPipe) id: string,
    @Body(attemptBody) body: AttemptReturnFailedRequest,
  ) {
    return ok(req, await this.returns.attemptFailed(actor, id, body, meta(req)));
  }

  @Post(':id/collect')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'delivery:return-collect', limit: 30, windowSeconds: 60 })
  async collect(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', returnIdPipe) id: string,
    @Body(collectBody) body: CollectReturnRequest,
  ) {
    return ok(req, await this.returns.collect(actor, id, body.returnCode, meta(req)));
  }

  @Post(':id/hand-to-seller')
  @HttpCode(200)
  async handToSeller(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', returnIdPipe) id: string,
  ) {
    return ok(req, await this.returns.handToSeller(actor, id, meta(req)));
  }

  /** plan/47 RT5: send-back trip, the rejected items are on board. */
  @Post(':id/collect-from-seller')
  @HttpCode(200)
  async collectFromSeller(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', returnIdPipe) id: string,
  ) {
    return ok(req, await this.returns.collectFromSeller(actor, id, meta(req)));
  }

  /** plan/47 RT5: send-back trip, delivered with the buyer's code. */
  @Post(':id/deliver-to-buyer')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'delivery:return-collect', limit: 30, windowSeconds: 60 })
  async deliverToBuyer(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', returnIdPipe) id: string,
    @Body(collectBody) body: CollectReturnRequest,
  ) {
    return ok(req, await this.returns.deliverToBuyer(actor, id, body.returnCode, meta(req)));
  }
}
