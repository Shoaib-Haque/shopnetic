import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  reportRangeQuerySchema,
  sellerProductsReportQuerySchema,
  type SellerMoneyReport,
  type SellerProductsReport,
  type SellerSalesReport,
  type SellerTrafficReport,
  type SellerTrafficTerms,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { SellerReportsService } from './seller-reports.service.js';
import { SellerTrafficService } from './seller-traffic.service.js';

function setCsvHeaders(res: Response, filename: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.flushHeaders();
}

/** Seller Reporting & Analytics endpoints (plan/30 RP2). */
@Controller('seller/v1/reports')
@UseGuards(AuthGuard)
export class SellerReportsController {
  constructor(
    private readonly service: SellerReportsService,
    private readonly trafficService: SellerTrafficService,
  ) {}

  @Get('sales')
  async sales(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() rawQuery: unknown,
  ): Promise<{ data: SellerSalesReport; meta: { requestId: string } }> {
    const query = reportRangeQuerySchema.parse(rawQuery);
    const sellerId = await this.service.approvedSellerIdOf(actor);
    return ok(req, await this.service.getSales(sellerId, query));
  }

  @Get('products')
  async products(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() rawQuery: unknown,
  ): Promise<{ data: SellerProductsReport; meta: { requestId: string } }> {
    const query = sellerProductsReportQuerySchema.parse(rawQuery);
    const sellerId = await this.service.approvedSellerIdOf(actor);
    return ok(req, await this.service.getProducts(sellerId, query));
  }

  @Get('money')
  async money(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() rawQuery: unknown,
  ): Promise<{ data: SellerMoneyReport; meta: { requestId: string } }> {
    const query = reportRangeQuerySchema.parse(rawQuery);
    const sellerId = await this.service.approvedSellerIdOf(actor);
    return ok(req, await this.service.getMoney(sellerId, query));
  }

  /** plan/53 SD3: traffic and conversion. */
  @Get('traffic')
  async traffic(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() rawQuery: unknown,
  ): Promise<{ data: SellerTrafficReport; meta: { requestId: string } }> {
    const query = sellerProductsReportQuerySchema.parse(rawQuery);
    const sellerId = await this.service.approvedSellerIdOf(actor);
    return ok(req, await this.trafficService.getTraffic(sellerId, query));
  }

  @Get('traffic/terms')
  async trafficTerms(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: SellerTrafficTerms; meta: { requestId: string } }> {
    const sellerId = await this.service.approvedSellerIdOf(actor);
    return ok(req, await this.trafficService.getTerms(sellerId));
  }

  @Get('traffic/export')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller-reports-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async exportTraffic(
    @CurrentActor() actor: Actor,
    @Query() rawQuery: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const query = reportRangeQuerySchema.parse(rawQuery);
    const sellerId = await this.service.approvedSellerIdOf(actor);
    setCsvHeaders(res, `shopnetic-traffic-${query.from}-${query.to}.csv`);
    await this.trafficService.streamTrafficCsv(sellerId, query, (chunk) => {
      res.write(chunk);
    });
    res.end();
  }

  @Get('sales/export')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller-reports-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async exportSales(
    @CurrentActor() actor: Actor,
    @Query() rawQuery: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const query = reportRangeQuerySchema.parse(rawQuery);
    const sellerId = await this.service.approvedSellerIdOf(actor);
    setCsvHeaders(res, `shopnetic-sales-${query.from}-${query.to}.csv`);
    await this.service.streamSalesCsv(sellerId, query, (chunk) => {
      res.write(chunk);
    });
    res.end();
  }

  @Get('products/export')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller-reports-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async exportProducts(
    @CurrentActor() actor: Actor,
    @Query() rawQuery: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const query = reportRangeQuerySchema.parse(rawQuery);
    const sellerId = await this.service.approvedSellerIdOf(actor);
    setCsvHeaders(res, `shopnetic-products-${query.from}-${query.to}.csv`);
    await this.service.streamProductsCsv(sellerId, query, (chunk) => {
      res.write(chunk);
    });
    res.end();
  }

  @Get('money/export')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller-reports-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async exportMoney(
    @CurrentActor() actor: Actor,
    @Query() rawQuery: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const query = reportRangeQuerySchema.parse(rawQuery);
    const sellerId = await this.service.approvedSellerIdOf(actor);
    setCsvHeaders(res, `shopnetic-money-${query.from}-${query.to}.csv`);
    await this.service.streamMoneyCsv(sellerId, query, (chunk) => {
      res.write(chunk);
    });
    res.end();
  }
}
