import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  createReturnRequestSchema,
  returnPreviewRequestSchema,
  type CreateReturnRequest,
  type ReturnPreviewRequest,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { BuyerActiveGuard } from '../auth/buyer-active.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { RateLimit } from '../rate-limit/rate-limit.decorator.js';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard.js';
import { ReturnsService } from './returns.service.js';

const createReturnBody = new ZodBodyPipe(createReturnRequestSchema.omit({ subOrderId: true }));
const previewReturnBody = new ZodBodyPipe(returnPreviewRequestSchema);

@Controller('orders/v1')
@UseGuards(AuthGuard, BuyerActiveGuard)
export class BuyerReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Post('orders/:orderNumber/parcels/:subOrderId/returns/preview')
  @HttpCode(200)
  async preview(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('orderNumber') orderNumber: string,
    @Param('subOrderId') subOrderId: string,
    @Body(previewReturnBody) body: ReturnPreviewRequest,
  ) {
    return ok(
      req,
      await this.returns.previewBuyerReturn(actor.accountId, orderNumber, subOrderId, body),
    );
  }

  @Post('orders/:orderNumber/parcels/:subOrderId/returns')
  @HttpCode(201)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'buyer:return-create', limit: 20, windowSeconds: 60 })
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('orderNumber') orderNumber: string,
    @Param('subOrderId') subOrderId: string,
    @Body(createReturnBody) body: Omit<CreateReturnRequest, 'subOrderId'>,
  ) {
    return ok(
      req,
      await this.returns.createBuyerReturn(actor.accountId, orderNumber, subOrderId, {
        ...body,
        subOrderId,
      }),
    );
  }

  @Get('returns/:returnNumber')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
  ) {
    return ok(req, await this.returns.getBuyerReturn(actor.accountId, returnNumber));
  }

  @Post('returns/:returnNumber/cancel')
  @HttpCode(200)
  async cancel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
  ) {
    return ok(req, await this.returns.cancelBuyerReturn(actor.accountId, returnNumber));
  }
}
