import type { Prisma } from '@shopnetic/db';
import { Injectable, Logger } from '@nestjs/common';
import {
  BULK_IMPORT_MAX_FILE_BYTES,
  BULK_IMPORT_MAX_ROWS,
  csvOfferRowProblem,
  csvOfferRowSchema,
  type BulkExportOffersQuery,
  type BulkImportJob,
  type BulkImportRowError,
  type DryRunImportResponse,
} from '@shopnetic/contracts';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { BulkImportQueueService } from '../queue/bulk-import-queue.service.js';
import { AuditService } from '../audit/audit.service.js';
import { parseCsv, stringifyCsv } from '../common/csv.js';
import { AppError } from '../common/app-error.js';
import type { requestMeta } from '../common/request-meta.js';
import { assertMemberCan, ownSellerWhere } from '../seller/acting-seller.js';

@Injectable()
export class BulkOfferService {
  private readonly logger = new Logger(BulkOfferService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queue: BulkImportQueueService,
    private readonly audit: AuditService,
  ) {}

  async getTemplate(sellerId?: string): Promise<string> {
    let warehouseName = 'Default Warehouse';
    if (sellerId) {
      const wh = await this.prisma.warehouse.findFirst({
        where: { sellerId, deletedAt: null },
        orderBy: { isDefault: 'desc' },
      });
      if (wh) warehouseName = wh.name;
    }

    const headers = [
      'variantSku',
      'priceMinor',
      'currency',
      'condition',
      'conditionNotes',
      'handlingDays',
      'minQty',
      'maxQty',
      'warehouseName',
      'initialStock',
    ];
    const sampleRow = [
      'SAMPLE-SKU-123',
      '2999',
      'USD',
      'new',
      'Brand new in box',
      1,
      1,
      10,
      warehouseName,
      50,
    ];

    return stringifyCsv([headers, sampleRow]);
  }

  async dryRun(fileKey: string, actor: Actor, sellerId?: string): Promise<DryRunImportResponse> {
    const targetSellerId = await this.resolveTargetSellerId(actor, sellerId);
    assertCan(actor, Permission.OFFER_MANAGE, { sellerId: targetSellerId });

    const rawBuffer = await this.storage.readFileBuffer(fileKey);
    if (rawBuffer.length > BULK_IMPORT_MAX_FILE_BYTES) {
      throw new AppError('IMPORT_FILE_TOO_LARGE', 413, {
        detail: `File size exceeds the 5MB limit (${BULK_IMPORT_MAX_FILE_BYTES} bytes)`,
      });
    }

    const text = rawBuffer.toString('utf-8');
    const rows = parseCsv(text);
    if (rows.length <= 1) {
      throw new AppError('IMPORT_FILE_EMPTY', 422, {
        detail: 'CSV file contains no data rows',
      });
    }

    const dataRows = rows.slice(1);
    if (dataRows.length > BULK_IMPORT_MAX_ROWS) {
      throw new AppError('IMPORT_ROW_LIMIT_EXCEEDED', 422, {
        detail: `CSV row count (${dataRows.length}) exceeds the maximum allowed limit of ${BULK_IMPORT_MAX_ROWS} rows`,
      });
    }

    const header = rows[0]!.map((h) => h.toLowerCase());
    const skuIdx =
      header.indexOf('variantsku') !== -1 ? header.indexOf('variantsku') : header.indexOf('sku');
    const priceIdx =
      header.indexOf('priceminor') !== -1 ? header.indexOf('priceminor') : header.indexOf('price');
    const currencyIdx = header.indexOf('currency');
    const conditionIdx = header.indexOf('condition');
    const notesIdx = header.indexOf('conditionnotes');
    const handlingIdx = header.indexOf('handlingdays');
    const minQtyIdx = header.indexOf('minqty');
    const maxQtyIdx = header.indexOf('maxqty');
    const warehouseIdx = header.indexOf('warehousename');
    const initialStockIdx = header.indexOf('initialstock');

    if (skuIdx === -1 || priceIdx === -1 || currencyIdx === -1) {
      throw new AppError('IMPORT_FILE_INVALID', 422, {
        detail: 'CSV missing required headers: variantSku, priceMinor, currency',
      });
    }

    // Pre-fetch seller warehouses for fast warehouse lookup
    const warehouses = await this.prisma.warehouse.findMany({
      where: { sellerId: targetSellerId, deletedAt: null },
      select: { id: true, name: true },
    });
    const warehouseMap = new Map(warehouses.map((w) => [w.name.toLowerCase().trim(), w.id]));

    // Pre-fetch variants in file
    const skus = Array.from(new Set(dataRows.map((r) => r[skuIdx]?.trim()).filter(Boolean)));
    const variants = await this.prisma.variant.findMany({
      where: {
        skuCode: { in: skus as string[] },
        deletedAt: null,
      },
      select: {
        id: true,
        skuCode: true,
        status: true,
        product: { select: { id: true, status: true, deletedAt: true, kind: true } },
      },
    });
    const variantMap = new Map(variants.map((v) => [v.skuCode!, v]));
    const [seller, offers] = await Promise.all([
      this.prisma.seller.findUnique({
        where: { id: targetSellerId },
        select: { digitalAllowedAt: true },
      }),
      this.prisma.offer.findMany({
        where: {
          sellerId: targetSellerId,
          variantId: { in: variants.map((v) => v.id) },
          deletedAt: null,
        },
        select: { variantId: true, salePriceMinor: true },
      }),
    ]);
    const salePriceOf = new Map(offers.map((o) => [o.variantId, o.salePriceMinor]));

    const errors: BulkImportRowError[] = [];

    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i]!;
      const rowNum = i + 2; // 1-indexed, header is row 1
      const sku = row[skuIdx]?.trim();
      const rawPrice = row[priceIdx]?.trim();
      const rawCurrency = row[currencyIdx]?.trim()?.toUpperCase();
      const rawCondition = conditionIdx !== -1 ? row[conditionIdx]?.trim() || undefined : undefined;
      const rawNotes = notesIdx !== -1 ? row[notesIdx]?.trim() || undefined : undefined;
      const rawHandling = handlingIdx !== -1 ? row[handlingIdx]?.trim() || undefined : undefined;
      const rawMinQty = minQtyIdx !== -1 ? row[minQtyIdx]?.trim() || undefined : undefined;
      const rawMaxQty = maxQtyIdx !== -1 ? row[maxQtyIdx]?.trim() || undefined : undefined;
      const rawWarehouse = warehouseIdx !== -1 ? row[warehouseIdx]?.trim() || undefined : undefined;
      const rawStock =
        initialStockIdx !== -1 ? row[initialStockIdx]?.trim() || undefined : undefined;

      const parsed = csvOfferRowSchema.safeParse({
        variantSku: sku,
        priceMinor: rawPrice,
        currency: rawCurrency,
        condition: rawCondition,
        conditionNotes: rawNotes,
        handlingDays: rawHandling,
        minQty: rawMinQty,
        maxQty: rawMaxQty,
        warehouseName: rawWarehouse,
        initialStock: rawStock,
      });

      if (!parsed.success) {
        errors.push({
          rowNumber: rowNum,
          sku,
          error: parsed.error.issues.map((iss) => iss.message).join(', '),
        });
        continue;
      }

      const validRow = parsed.data;

      // Business rule checks
      const variant = sku ? variantMap.get(sku) : undefined;
      if (!variant) {
        errors.push({
          rowNumber: rowNum,
          sku,
          error: `Variant with SKU "${sku}" not found or archived in catalog`,
        });
        continue;
      }

      if (variant.status !== 'active') {
        errors.push({
          rowNumber: rowNum,
          sku,
          error: `Variant "${sku}" is not active (status: ${variant.status})`,
        });
        continue;
      }

      if (!variant.product || variant.product.deletedAt || variant.product.status !== 'active') {
        errors.push({
          rowNumber: rowNum,
          sku,
          error: `Base product for variant "${sku}" is not active or archived`,
        });
        continue;
      }

      const problem = csvOfferRowProblem(validRow, {
        isDigital: variant.product.kind !== 'physical',
        isDigitalAllowed: Boolean(seller?.digitalAllowedAt),
        salePriceMinor: salePriceOf.get(variant.id) ?? null,
      });
      if (problem) {
        errors.push({ rowNumber: rowNum, sku, error: problem });
        continue;
      }

      if (validRow.initialStock > 0) {
        if (!validRow.warehouseName) {
          errors.push({
            rowNumber: rowNum,
            sku,
            error: 'warehouseName is required when initialStock > 0',
          });
          continue;
        }
        if (!warehouseMap.has(validRow.warehouseName.toLowerCase().trim())) {
          errors.push({
            rowNumber: rowNum,
            sku,
            error: `Warehouse "${validRow.warehouseName}" does not exist for this seller`,
          });
          continue;
        }
      }
    }

    return {
      totalRows: dataRows.length,
      validRows: dataRows.length - errors.length,
      invalidRows: errors.length,
      errors,
    };
  }

  async commit(
    fileKey: string,
    actor: Actor,
    sellerId?: string,
    meta?: ReturnType<typeof requestMeta>,
  ): Promise<{ jobId: string }> {
    const targetSellerId = await this.resolveTargetSellerId(actor, sellerId);
    assertCan(actor, Permission.OFFER_MANAGE, { sellerId: targetSellerId });

    // Validate file & counts first (mirrors dryRun)
    const dryRunRes = await this.dryRun(fileKey, actor, targetSellerId);

    const job = await this.prisma.importJob.create({
      data: {
        type: 'offers',
        plane: actor.plane,
        actorId: actor.accountId,
        sellerId: targetSellerId,
        fileKey,
        status: 'pending',
        totalRows: dryRunRes.totalRows,
        processedRows: 0,
        succeededRows: 0,
        failedRows: 0,
      },
    });

    // Enqueue BullMQ worker job
    await this.queue.enqueueBulkImport({
      importJobId: job.id,
      type: 'offers',
      plane: actor.plane,
      actorId: actor.accountId,
      sellerId: targetSellerId,
      fileKey,
    });

    // Write audit event with DUAL ACTOR ATTRIBUTION
    await this.audit.record({
      actorAccountId: actor.accountId,
      action: 'inventory.bulk_import_queued',
      targetType: 'import_job',
      targetId: job.id,
      after: {
        actorId: actor.accountId,
        plane: actor.plane,
        sellerId: targetSellerId,
        fileKey,
        totalRows: dryRunRes.totalRows,
        validRows: dryRunRes.validRows,
        invalidRows: dryRunRes.invalidRows,
      },
      ...(meta?.correlationId ? { correlationId: meta.correlationId } : {}),
      ...(meta?.ip ? { ip: meta.ip } : {}),
    });

    return { jobId: job.id };
  }

  async getJob(jobId: string, actor: Actor): Promise<BulkImportJob> {
    const job = await this.prisma.importJob.findUnique({
      where: { id: jobId },
    });
    if (!job) {
      throw new AppError('IMPORT_JOB_NOT_FOUND', 404, {
        detail: `Import job ${jobId} not found`,
      });
    }

    if (actor.plane === 'marketplace') {
      const seller = await this.prisma.seller.findUnique({
        where: ownSellerWhere(actor),
      });
      if (!seller || job.sellerId !== seller.id) {
        throw new AppError('FORBIDDEN', 403, {
          detail: 'Cannot inspect import jobs belonging to a different seller',
        });
      }
      assertMemberCan(actor, seller.id, Permission.SELLER_CATALOG_MANAGE);
    }

    return {
      id: job.id,
      type: job.type as 'offers' | 'products',
      plane: job.plane as 'marketplace' | 'staff',
      actorId: job.actorId,
      sellerId: job.sellerId,
      fileKey: job.fileKey,
      status: job.status as 'pending' | 'processing' | 'completed' | 'failed',
      totalRows: job.totalRows,
      processedRows: job.processedRows,
      succeededRows: job.succeededRows,
      failedRows: job.failedRows,
      rowErrors: (job.rowErrors as BulkImportRowError[] | null) ?? null,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
      completedAt: job.completedAt ? job.completedAt.toISOString() : null,
    };
  }

  async exportOffers(query: BulkExportOffersQuery, actor: Actor): Promise<string> {
    // The admin product window: that product's offers from all shops, with the shop name.
    const productId = actor.plane === 'staff' ? query.productId : undefined;
    let scope: Prisma.OfferWhereInput;
    if (productId) {
      assertCan(actor, Permission.OFFER_MANAGE);
      const own = await this.prisma.variant.findMany({
        where: { productId },
        select: { id: true },
      });
      scope = { variantId: { in: own.map((v) => v.id) } };
    } else {
      const targetSellerId = await this.resolveTargetSellerId(actor, query.sellerId);
      assertCan(actor, Permission.OFFER_MANAGE, { sellerId: targetSellerId });
      scope = { sellerId: targetSellerId };
    }

    const offers = await this.prisma.offer.findMany({
      where: {
        ...scope,
        deletedAt: null,
        ...(query.status && query.status !== 'all' ? { status: query.status } : {}),
      },
      include: {
        stocks: { include: { warehouse: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const variantIds = Array.from(new Set(offers.map((o) => o.variantId)));
    const variants = await this.prisma.variant.findMany({
      where: { id: { in: variantIds } },
      include: { product: true },
    });
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    const shops = productId
      ? await this.prisma.seller.findMany({
          where: { id: { in: offers.map((o) => o.sellerId) } },
          select: { id: true, legalName: true, shop: { select: { displayName: true } } },
        })
      : [];
    const shopNames = new Map(shops.map((s) => [s.id, s.shop?.displayName ?? s.legalName ?? '']));

    const headers = [
      ...(productId ? ['shopName'] : []),
      'offerId',
      'variantSku',
      'productTitle',
      'priceMinor',
      'currency',
      'salePriceMinor',
      'condition',
      'conditionNotes',
      'handlingDays',
      'minQty',
      'maxQty',
      'status',
      'totalOnHand',
      'totalAvailable',
      'warehouseStocks',
    ];

    const dataRows = offers.map((o) => {
      const variant = variantMap.get(o.variantId);
      const productTitle =
        (variant?.product?.titleI18n as Record<string, string> | null)?.['en'] ??
        variant?.product?.slug ??
        '';
      const totalOnHand = o.stocks.reduce((acc, s) => acc + s.onHand, 0);
      const totalAvailable = o.stocks.reduce(
        (acc, s) => acc + Math.max(0, s.onHand - s.reserved),
        0,
      );
      const warehouseStocks = o.stocks.map((s) => `${s.warehouse.name}:${s.onHand}`).join('; ');

      return [
        ...(productId ? [shopNames.get(o.sellerId) ?? ''] : []),
        o.id,
        variant?.skuCode ?? '',
        productTitle,
        o.priceMinor.toString(),
        o.currency,
        o.salePriceMinor?.toString() ?? '',
        o.condition,
        o.conditionNotes ?? '',
        o.handlingDays,
        o.minQty,
        o.maxQty ?? '',
        o.status,
        totalOnHand,
        totalAvailable,
        warehouseStocks,
      ];
    });

    return stringifyCsv([headers, ...dataRows]);
  }

  private async resolveTargetSellerId(actor: Actor, requestedSellerId?: string): Promise<string> {
    if (actor.plane === 'marketplace') {
      const seller = await this.prisma.seller.findUnique({
        where: ownSellerWhere(actor),
      });
      if (!seller || seller.deletedAt || seller.status !== 'approved') {
        throw new AppError('SELLER_NOT_APPROVED', 403, {
          detail: 'Seller is not approved or not found',
        });
      }
      assertMemberCan(actor, seller.id, Permission.SELLER_CATALOG_MANAGE);
      return seller.id;
    }

    if (!requestedSellerId) {
      throw new AppError('VALIDATION_ERROR', 400, {
        detail: 'sellerId is required when importing offers as staff',
      });
    }

    const seller = await this.prisma.seller.findUnique({
      where: { id: requestedSellerId },
    });
    if (!seller || seller.deletedAt || seller.status !== 'approved') {
      throw new AppError('SELLER_NOT_APPROVED', 403, {
        detail: `Target seller ${requestedSellerId} is not approved or not found`,
      });
    }
    return seller.id;
  }
}
