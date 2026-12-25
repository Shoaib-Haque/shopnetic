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
import type { Actor } from '@shopnetic/auth';
import {
  listOwnPayoutsQuerySchema,
  payoutTermsAcceptInputSchema,
  statementDownloadQuerySchema,
  type SellerStatement,
  type StatementDownload,
  type SellerOwnPayout,
  type SellerPayoutOverview,
  type SellerPayoutTermsView,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { SellerOwnPayoutsService } from './seller-own-payouts.service.js';
import { SellerStatementsService } from './seller-statements.service.js';
import { assertSellerOwner } from '../seller/acting-seller.js';

const statementIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'statement not found' }),
});

/** Seller `/balance` payouts (plan/45 P4). Stripe setup lives in `seller/v1/payouts/stripe`. */
@Controller('seller/v1/payouts')
@UseGuards(AuthGuard)
export class SellerOwnPayoutsController {
  constructor(
    private readonly service: SellerOwnPayoutsService,
    private readonly statements: SellerStatementsService,
  ) {}

  @Get('overview')
  async overview(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: SellerPayoutOverview; meta: { requestId: string } }> {
    return ok(req, await this.service.overview(actor));
  }

  @Get('list')
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() query: unknown,
  ): Promise<{ data: SellerOwnPayout[]; meta: { requestId: string; nextCursor: string | null } }> {
    const res = await this.service.list(actor, listOwnPayoutsQuerySchema.parse(query));
    return ok(req, res.items, { nextCursor: res.nextCursor });
  }

  @Get('terms')
  async terms(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: SellerPayoutTermsView; meta: { requestId: string } }> {
    return ok(req, await this.service.terms(actor));
  }

  @Post('terms/accept')
  @HttpCode(200)
  async acceptTerms(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() body: unknown,
  ): Promise<{ data: SellerPayoutTermsView; meta: { requestId: string } }> {
    assertSellerOwner(actor);
    return ok(
      req,
      await this.service.acceptTerms(actor, payoutTermsAcceptInputSchema.parse(body ?? {})),
    );
  }

  /** Monthly statements, newest first (plan/45 PO-T32). */
  @Get('statements')
  async listStatements(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: SellerStatement[]; meta: { requestId: string } }> {
    return ok(req, await this.statements.list(await this.service.sellerIdOf(actor)));
  }

  /** Short signed link to the PDF or CSV; another seller's statement is 403 (D2). */
  @Get('statements/:id/download')
  async downloadStatement(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', statementIdPipe) id: string,
    @Query() query: unknown,
  ): Promise<{ data: StatementDownload; meta: { requestId: string } }> {
    const { format } = statementDownloadQuerySchema.parse(query);
    const sellerId = await this.service.sellerIdOf(actor);
    return ok(req, await this.statements.download(id, format, { sellerId, owner: 'seller' }));
  }
}
