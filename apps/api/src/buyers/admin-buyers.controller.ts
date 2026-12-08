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
  adminBuyerActionInputSchema,
  adminBuyerAnonymizeInputSchema,
  type AdminBuyerAnonymizeInput,
  adminBuyerListQuerySchema,
  adminBuyerTaxExemptInputSchema,
  adminBuyerTaxExemptRemoveSchema,
  type AdminBuyerTaxExemptParsed,
  type AdminBuyerTaxExemptRemove,
  type AdminBuyerActionParsed,
  type AdminBuyerDetail,
  type AdminBuyerListQuery,
  type AdminBuyerSummary,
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
import { AdminBuyersService } from './admin-buyers.service.js';

const listQuery = new ZodBodyPipe(adminBuyerListQuerySchema);
const actionBody = new ZodBodyPipe(adminBuyerActionInputSchema);
const anonymizeBody = new ZodBodyPipe(adminBuyerAnonymizeInputSchema);
const taxExemptBody = new ZodBodyPipe(adminBuyerTaxExemptInputSchema);
const taxExemptRemoveBody = new ZodBodyPipe(adminBuyerTaxExemptRemoveSchema);
const buyerId = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('BUYER_NOT_FOUND', 404, { detail: 'buyer not found' }),
});

type Envelope<T> = { data: T; meta: { requestId: string } };

/**
 * Buyers for staff (plan/43 BM1). Reading needs `buyer:read`; each action checks its own
 * permission in the service (`buyer:suspend` or `buyer:ban`, BM-D1).
 */
@Controller('admin/v1/buyers')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.BUYER_READ)
export class AdminBuyersController {
  constructor(private readonly buyers: AdminBuyersService) {}

  @Get()
  async list(
    @Req() req: Request,
    @Query(listQuery) query: AdminBuyerListQuery,
  ): Promise<{
    data: AdminBuyerSummary[];
    meta: { requestId: string; nextCursor: string | null };
  }> {
    const page = await this.buyers.list(query);
    return ok(req, page.data, { nextCursor: page.nextCursor });
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', buyerId) id: string,
  ): Promise<Envelope<AdminBuyerDetail>> {
    return ok(req, await this.buyers.get(actor, id));
  }

  @Post(':id/status')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:buyer-status', limit: 30, windowSeconds: 60 })
  async act(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', buyerId) id: string,
    @Body(actionBody) body: AdminBuyerActionParsed,
  ): Promise<Envelope<AdminBuyerDetail>> {
    return ok(req, await this.buyers.act(actor, id, body, meta(req)));
  }

  /** BM3: GDPR anonymize (`buyer:anonymize`, checked in the service). Cannot be undone. */
  @Post(':id/anonymize')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:buyer-anonymize', limit: 10, windowSeconds: 60 })
  async anonymize(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', buyerId) id: string,
    @Body(anonymizeBody) body: AdminBuyerAnonymizeInput,
  ): Promise<Envelope<AdminBuyerDetail>> {
    return ok(req, await this.buyers.anonymize(actor, id, body, meta(req)));
  }

  /** plan/33 TX-T18: mark tax exempt (`buyer:tax`, checked in the service). */
  @Post(':id/tax-exempt')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:buyer-tax', limit: 30, windowSeconds: 60 })
  async setTaxExempt(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', buyerId) id: string,
    @Body(taxExemptBody) body: AdminBuyerTaxExemptParsed,
  ): Promise<Envelope<AdminBuyerDetail>> {
    return ok(req, await this.buyers.setTaxExempt(actor, id, body, meta(req)));
  }

  /** plan/33 TX-T18: remove the tax exemption (`buyer:tax`). */
  @Post(':id/tax-exempt/remove')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:buyer-tax', limit: 30, windowSeconds: 60 })
  async removeTaxExempt(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', buyerId) id: string,
    @Body(taxExemptRemoveBody) body: AdminBuyerTaxExemptRemove,
  ): Promise<Envelope<AdminBuyerDetail>> {
    return ok(req, await this.buyers.removeTaxExempt(actor, id, body, meta(req)));
  }
}
