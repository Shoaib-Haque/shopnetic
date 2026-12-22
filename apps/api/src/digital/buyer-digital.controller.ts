import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  myDigitalListQuerySchema,
  myDigitalRefundRequestSchema,
  type MyDigitalItem,
  type MyDigitalRefund,
  type MyDownloadLink,
  type MyLicenseKey,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { BuyerDigitalService } from './buyer-digital.service.js';

/** A malformed id is simply not there. */
const idPipe = new ParseUUIDPipe({
  exceptionFactory: () =>
    new AppError('DIGITAL_ACCESS_NOT_FOUND', 404, { detail: 'item not found' }),
});

/** plan/51 DG3: a buyer's digital items. Only the buyer's own; never cached. */
@Controller('digital/v1/me/items')
@UseGuards(AuthGuard)
export class BuyerDigitalController {
  constructor(private readonly digital: BuyerDigitalService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() query: unknown,
  ): Promise<{ data: MyDigitalItem[]; meta: { requestId: string } }> {
    const { orderNumber } = myDigitalListQuerySchema.parse(query);
    return ok(req, await this.digital.list(actor.accountId, orderNumber));
  }

  @Post(':accessId/files/:rootId/link')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'digital:download-link', limit: 30, windowSeconds: 60 })
  async fileLink(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('accessId', idPipe) accessId: string,
    @Param('rootId', idPipe) rootId: string,
  ): Promise<{ data: MyDownloadLink; meta: { requestId: string } }> {
    return ok(req, await this.digital.fileLink(actor.accountId, accessId, rootId));
  }

  @Post(':accessId/key')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'digital:key-view', limit: 20, windowSeconds: 60 })
  async showKey(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('accessId', idPipe) accessId: string,
  ): Promise<{ data: MyLicenseKey; meta: { requestId: string } }> {
    return ok(req, await this.digital.showKey(actor.accountId, accessId));
  }

  /** DG-T15: "Refund" of unused items of one order part, at once. */
  @Post('refund')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'digital:refund', limit: 10, windowSeconds: 60 })
  async refund(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() body: unknown,
  ): Promise<{ data: MyDigitalRefund; meta: { requestId: string } }> {
    const { accessIds } = myDigitalRefundRequestSchema.parse(body);
    return ok(req, await this.digital.refund(actor.accountId, accessIds));
  }
}
