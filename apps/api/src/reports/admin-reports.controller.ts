import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { can, Permission, type Actor } from '@shopnetic/auth';
import {
  adminListReportQuerySchema,
  adminSalesReportQuerySchema,
  reportRangeQuerySchema,
  type AdminCategoriesReport,
  type AdminMoneyReport,
  type AdminOperationsReport,
  type AdminProductsReport,
  type AdminSalesReport,
  type AdminSellersReport,
} from '@shopnetic/contracts';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { AdminReportsService } from './admin-reports.service.js';

function setCsvHeaders(res: Response, filename: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.flushHeaders();
}

/** Admin Reporting & Analytics endpoints (plan/30 RP3). */
@Controller('admin/v1/reports')
@UseGuards(StaffAuthGuard, PermissionGuard)
export class AdminReportsController {
  constructor(private readonly service: AdminReportsService) {}

  @Get('sales')
  @RequirePermission(Permission.REPORT_READ)
  async sales(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() rawQuery: unknown,
  ): Promise<{ data: AdminSalesReport; meta: { requestId: string } }> {
    const query = adminSalesReportQuerySchema.parse(rawQuery);
    return ok(
      req,
      await this.service.getSales(query, {
        canReadFinance: can(actor, Permission.REPORT_FINANCE_READ),
      }),
    );
  }

  @Get('sellers')
  @RequirePermission(Permission.REPORT_READ)
  async sellers(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() rawQuery: unknown,
  ): Promise<{ data: AdminSellersReport; meta: { requestId: string } }> {
    const query = adminListReportQuerySchema.parse(rawQuery);
    return ok(
      req,
      await this.service.getSellers(query, {
        canReadFinance: can(actor, Permission.REPORT_FINANCE_READ),
      }),
    );
  }

  @Get('categories')
  @RequirePermission(Permission.REPORT_READ)
  async categories(
    @Req() req: Request,
    @Query() rawQuery: unknown,
  ): Promise<{ data: AdminCategoriesReport; meta: { requestId: string } }> {
    const query = adminListReportQuerySchema.parse(rawQuery);
    return ok(req, await this.service.getCategories(query));
  }

  @Get('products')
  @RequirePermission(Permission.REPORT_READ)
  async products(
    @Req() req: Request,
    @Query() rawQuery: unknown,
  ): Promise<{ data: AdminProductsReport; meta: { requestId: string } }> {
    const query = adminListReportQuerySchema.parse(rawQuery);
    return ok(req, await this.service.getProducts(query));
  }

  @Get('operations')
  @RequirePermission(Permission.REPORT_READ)
  async operations(
    @Req() req: Request,
    @Query() rawQuery: unknown,
  ): Promise<{ data: AdminOperationsReport; meta: { requestId: string } }> {
    const query = reportRangeQuerySchema.parse(rawQuery);
    return ok(req, await this.service.getOperations(query));
  }

  @Get('money')
  @RequirePermission(Permission.REPORT_FINANCE_READ)
  async money(
    @Req() req: Request,
    @Query() rawQuery: unknown,
  ): Promise<{ data: AdminMoneyReport; meta: { requestId: string } }> {
    const query = reportRangeQuerySchema.parse(rawQuery);
    return ok(req, await this.service.getMoney(query));
  }

  @Get('sales/export')
  @RequirePermission(Permission.REPORT_READ)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin-reports-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async exportSales(
    @CurrentActor() actor: Actor,
    @Query() rawQuery: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const query = adminSalesReportQuerySchema.parse(rawQuery);
    setCsvHeaders(res, `shopnetic-sales-${query.from}-${query.to}.csv`);
    await this.service.streamSalesCsv(
      query,
      { canReadFinance: can(actor, Permission.REPORT_FINANCE_READ) },
      (chunk) => {
        res.write(chunk);
      },
    );
    res.end();
  }

  @Get('sellers/export')
  @RequirePermission(Permission.REPORT_READ)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin-reports-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async exportSellers(
    @CurrentActor() actor: Actor,
    @Query() rawQuery: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const query = adminListReportQuerySchema.parse(rawQuery);
    setCsvHeaders(res, `shopnetic-sellers-${query.from}-${query.to}.csv`);
    await this.service.streamSellersCsv(
      query,
      { canReadFinance: can(actor, Permission.REPORT_FINANCE_READ) },
      (chunk) => {
        res.write(chunk);
      },
    );
    res.end();
  }

  @Get('categories/export')
  @RequirePermission(Permission.REPORT_READ)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin-reports-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async exportCategories(@Query() rawQuery: unknown, @Res() res: Response): Promise<void> {
    const query = adminListReportQuerySchema.parse(rawQuery);
    setCsvHeaders(res, `shopnetic-categories-${query.from}-${query.to}.csv`);
    await this.service.streamCategoriesCsv(query, (chunk) => {
      res.write(chunk);
    });
    res.end();
  }

  @Get('products/export')
  @RequirePermission(Permission.REPORT_READ)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin-reports-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async exportProducts(@Query() rawQuery: unknown, @Res() res: Response): Promise<void> {
    const query = adminListReportQuerySchema.parse(rawQuery);
    setCsvHeaders(res, `shopnetic-products-${query.from}-${query.to}.csv`);
    await this.service.streamProductsCsv(query, (chunk) => {
      res.write(chunk);
    });
    res.end();
  }

  @Get('operations/export')
  @RequirePermission(Permission.REPORT_READ)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin-reports-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async exportOperations(@Query() rawQuery: unknown, @Res() res: Response): Promise<void> {
    const query = reportRangeQuerySchema.parse(rawQuery);
    setCsvHeaders(res, `shopnetic-operations-${query.from}-${query.to}.csv`);
    await this.service.streamOperationsCsv(query, (chunk) => {
      res.write(chunk);
    });
    res.end();
  }

  @Get('money/export')
  @RequirePermission(Permission.REPORT_FINANCE_READ)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin-reports-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async exportMoney(@Query() rawQuery: unknown, @Res() res: Response): Promise<void> {
    const query = reportRangeQuerySchema.parse(rawQuery);
    setCsvHeaders(res, `shopnetic-money-${query.from}-${query.to}.csv`);
    await this.service.streamMoneyCsv(query, (chunk) => {
      res.write(chunk);
    });
    res.end();
  }
}
