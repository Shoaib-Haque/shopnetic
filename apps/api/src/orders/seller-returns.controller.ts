import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import type { Actor } from '@shopnetic/auth';
import {
  inspectReturnRequestSchema,
  requestLabelSchema,
  type RequestLabel,
  voidLabelSchema,
  type VoidLabel,
  sellerReturnListQuerySchema,
  type InspectReturnRequest,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { ReturnsService } from './returns.service.js';

const uploadUrlBody = new ZodBodyPipe(
  z.object({
    fileName: z.string().trim().min(1).max(200),
    contentType: z.string().trim().min(1).max(100),
  }),
);
const inspectBody = new ZodBodyPipe(inspectReturnRequestSchema);
const sendBackLabelBody = new ZodBodyPipe(requestLabelSchema);
const voidLabelBody = new ZodBodyPipe(voidLabelSchema);

/** A shop's grant is scoped to that shop, so the service checks `seller:returns:manage` once it knows the shop. */
@Controller('seller/v1/returns')
@UseGuards(AuthGuard)
export class SellerReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  async list(@Req() req: Request, @CurrentActor() actor: Actor, @Query() rawQuery: unknown) {
    const query = sellerReturnListQuerySchema.parse(rawQuery ?? {});
    const res = await this.returns.listSellerReturns(actor, query);
    return ok(req, res.data, { nextCursor: res.nextCursor });
  }

  @Get(':returnNumber')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
  ) {
    return ok(req, await this.returns.getSellerReturn(actor, returnNumber));
  }

  @Post('upload-url')
  @HttpCode(200)
  async uploadUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(uploadUrlBody) body: { fileName: string; contentType: string },
  ) {
    return ok(
      req,
      await this.returns.createSellerUploadUrl(actor, body.fileName, body.contentType),
    );
  }

  @Post(':returnNumber/inspect')
  @HttpCode(200)
  async inspect(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
    @Body(inspectBody) body: InspectReturnRequest,
  ) {
    return ok(req, await this.returns.inspectSellerReturn(actor, returnNumber, body));
  }

  /** plan/50 SH-T73: buys the send-back label of a carrier return; rate-limited (paid action). */
  @Post(':returnNumber/send-back-label')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller:label', limit: 20, windowSeconds: 60 })
  async sendBackLabel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
    @Body(sendBackLabelBody) body: RequestLabel,
  ) {
    return ok(req, await this.returns.sellerSendBackLabel(actor, returnNumber, body));
  }

  @Post(':returnNumber/send-back-label/void')
  @HttpCode(200)
  async voidSendBackLabel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
    @Body(voidLabelBody) body: VoidLabel,
  ) {
    return ok(req, await this.returns.sellerVoidSendBackLabel(actor, returnNumber, body));
  }

  @Get(':returnNumber/send-back-label/file')
  async sendBackLabelFile(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
  ) {
    return ok(req, await this.returns.sellerReturnLabelFile(actor, returnNumber));
  }
}
