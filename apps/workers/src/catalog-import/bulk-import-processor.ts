import type { Job } from 'bullmq';
import type { BulkImportJob } from '@shopnetic/events';
import {
  parseCsv,
  csvOfferRowProblem,
  csvOfferRowSchema,
  type BulkImportRowError,
} from '@shopnetic/contracts';
import { catchUpOfferPrice, Prisma, recordOfferPrice, type PrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import type { BulkImportStorageDriver } from './bulk-import-storage.js';
import { recalculateBuybox, type BuyboxRecalculateDb } from './recalculate-buybox.js';

const log = createLogger({ service: 'bulk-import-processor' });

export interface BulkImportTx {
  $queryRaw: Prisma.TransactionClient['$queryRaw'];
  offer: {
    findUnique: Prisma.TransactionClient['offer']['findUnique'];
    findFirst: Prisma.TransactionClient['offer']['findFirst'];
    create: Prisma.TransactionClient['offer']['create'];
    update: Prisma.TransactionClient['offer']['update'];
    findUniqueOrThrow: Prisma.TransactionClient['offer']['findUniqueOrThrow'];
  };
  stock: {
    upsert: Prisma.TransactionClient['stock']['upsert'];
    findMany: Prisma.TransactionClient['stock']['findMany'];
  };
}

export interface BulkImportDb extends BuyboxRecalculateDb {
  importJob: {
    findUnique: PrismaClient['importJob']['findUnique'];
    update: PrismaClient['importJob']['update'];
  };
  warehouse: {
    findMany: PrismaClient['warehouse']['findMany'];
  };
  variant: {
    findMany: PrismaClient['variant']['findMany'];
  };
  seller: {
    findUnique: PrismaClient['seller']['findUnique'];
  };
  inventoryOutbox: {
    create: PrismaClient['inventoryOutbox']['create'];
  };
}

/** An offer this file wrote; what others must hear about it. */
interface TouchedOffer {
  offerId: string;
  isNew: boolean;
  priceChanged: boolean;
}

export interface BulkImportJobContext {
  data: BulkImportJob;
  updateProgress: (progress: number) => Promise<unknown>;
}

export function processBulkImportJob(
  prisma: BulkImportDb,
  storage: BulkImportStorageDriver,
): (job: Job<BulkImportJob> | BulkImportJobContext) => Promise<void> {
  const db = prisma;
  return async (job: Job<BulkImportJob> | BulkImportJobContext): Promise<void> => {
    const { importJobId, fileKey, sellerId } = job.data;
    log.info({ importJobId, fileKey, sellerId }, 'starting bulk import job');

    const importJob = await db.importJob.findUnique({
      where: { id: importJobId },
    });
    if (!importJob || importJob.status === 'completed' || importJob.status === 'failed') {
      log.warn({ importJobId, status: importJob?.status }, 'job already resolved or not found');
      return;
    }

    await db.importJob.update({
      where: { id: importJobId },
      data: { status: 'processing' },
    });

    const fileBuffer = await storage.readBuffer(fileKey);
    if (!fileBuffer) {
      log.error({ importJobId, fileKey }, 'failed to read import file from storage');
      const rowErrors: BulkImportRowError[] = [
        { rowNumber: 1, error: 'Failed to read file from storage' },
      ];
      await db.importJob.update({
        where: { id: importJobId },
        data: {
          status: 'failed',
          rowErrors: rowErrors as Prisma.InputJsonValue,
          completedAt: new Date(),
        },
      });
      return;
    }

    const text = fileBuffer.toString('utf-8');
    const rows = parseCsv(text);
    if (rows.length <= 1) {
      const rowErrors: BulkImportRowError[] = [
        { rowNumber: 1, error: 'CSV file contains no data rows' },
      ];
      await db.importJob.update({
        where: { id: importJobId },
        data: {
          status: 'failed',
          rowErrors: rowErrors as Prisma.InputJsonValue,
          completedAt: new Date(),
        },
      });
      return;
    }

    const dataRows = rows.slice(1);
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

    const targetSellerId = sellerId ?? importJob.sellerId;
    if (!targetSellerId) {
      log.error({ importJobId }, 'missing sellerId for offer import');
      const rowErrors: BulkImportRowError[] = [{ rowNumber: 1, error: 'Missing target seller ID' }];
      await db.importJob.update({
        where: { id: importJobId },
        data: {
          status: 'failed',
          rowErrors: rowErrors as Prisma.InputJsonValue,
          completedAt: new Date(),
        },
      });
      return;
    }

    // Pre-fetch seller warehouses
    const warehouses = await db.warehouse.findMany({
      where: { sellerId: targetSellerId, deletedAt: null },
      select: { id: true, name: true, isDefault: true },
    });
    const warehouseMap = new Map(warehouses.map((w) => [w.name.toLowerCase().trim(), w.id]));
    const defaultWarehouseId = warehouses.find((w) => w.isDefault)?.id ?? warehouses[0]?.id;

    // Pre-fetch variants in file
    const skus = Array.from(new Set(dataRows.map((r) => r[skuIdx]?.trim()).filter(Boolean)));
    const variants = await db.variant.findMany({
      where: { skuCode: { in: skus as string[] }, deletedAt: null },
      select: {
        id: true,
        skuCode: true,
        status: true,
        product: { select: { id: true, status: true, deletedAt: true, kind: true } },
      },
    });
    const variantMap = new Map(variants.map((v) => [v.skuCode!, v]));

    const seller = await db.seller.findUnique({
      where: { id: targetSellerId },
      select: { digitalAllowedAt: true },
    });

    const errors: BulkImportRowError[] = [];
    let succeededRows = 0;
    /** By variant: a seller has one offer per variant. */
    const touched = new Map<string, TouchedOffer>();

    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i]!;
      const rowNum = i + 2;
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

      try {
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
          throw new Error(parsed.error.issues.map((iss) => iss.message).join(', '));
        }

        const validRow = parsed.data;
        const variant = sku ? variantMap.get(sku) : undefined;
        if (!variant) {
          throw new Error(`Variant "${sku}" not found in catalog`);
        }
        if (variant.status !== 'active') {
          throw new Error(`Variant "${sku}" is not active (${variant.status})`);
        }
        if (!variant.product || variant.product.deletedAt || variant.product.status !== 'active') {
          throw new Error(`Base product for "${sku}" is not active or archived`);
        }

        let assignedWarehouseId = defaultWarehouseId;
        if (validRow.warehouseName) {
          const matched = warehouseMap.get(validRow.warehouseName.toLowerCase().trim());
          if (!matched) {
            throw new Error(`Warehouse "${validRow.warehouseName}" not found for this seller`);
          }
          assignedWarehouseId = matched;
        }

        if (validRow.initialStock > 0 && !assignedWarehouseId) {
          throw new Error('A warehouse must be configured to assign initial stock');
        }

        const isDigital = variant.product.kind !== 'physical';
        // plan/51 DG-T28: staff look at a digital offer before it is sold; it never has stock.
        const initialStatus = isDigital
          ? 'under_review'
          : validRow.initialStock > 0
            ? 'active'
            : 'out_of_stock';
        const handlingDays = isDigital ? 0 : validRow.handlingDays;

        // Partial failure & Idempotent Upsert
        const offer = await db.$transaction(async (tx): Promise<TouchedOffer> => {
          const existingOffer = await tx.offer.findFirst({
            where: {
              sellerId: targetSellerId,
              variantId: variant.id,
              deletedAt: null,
            },
          });

          const problem = csvOfferRowProblem(validRow, {
            isDigital,
            isDigitalAllowed: Boolean(seller?.digitalAllowedAt),
            salePriceMinor: existingOffer?.salePriceMinor ?? null,
          });
          if (problem) throw new Error(problem);

          let offerId: string;
          if (existingOffer) {
            offerId = existingOffer.id;
            await catchUpOfferPrice(tx, offerId);
            await tx.offer.update({
              where: { id: existingOffer.id },
              data: {
                priceMinor: BigInt(validRow.priceMinor),
                currency: validRow.currency,
                condition: validRow.condition,
                conditionNotes: validRow.conditionNotes ?? null,
                handlingDays,
                minQty: validRow.minQty,
                maxQty: validRow.maxQty ?? null,
              },
            });
          } else {
            const created = await tx.offer.create({
              data: {
                sellerId: targetSellerId,
                variantId: variant.id,
                priceMinor: BigInt(validRow.priceMinor),
                currency: validRow.currency,
                condition: validRow.condition,
                conditionNotes: validRow.conditionNotes ?? null,
                handlingDays,
                minQty: validRow.minQty,
                maxQty: validRow.maxQty ?? null,
                status: initialStatus,
                ...(isDigital ? { changedMindReturnable: false } : {}),
              },
            });
            offerId = created.id;
          }
          await recordOfferPrice(tx, offerId);

          // No stock in the file (a list of new prices): the stock of a known offer stays.
          const hasStockCell = rawStock !== undefined || !existingOffer;
          if (!isDigital && assignedWarehouseId && hasStockCell) {
            await tx.stock.upsert({
              where: {
                offerId_warehouseId: {
                  offerId,
                  warehouseId: assignedWarehouseId,
                },
              },
              create: {
                offerId,
                warehouseId: assignedWarehouseId,
                onHand: validRow.initialStock,
                reserved: 0,
                safetyStock: 0,
              },
              update: {
                onHand: validRow.initialStock,
              },
            });

            // Auto-sync offer status with total available stock
            const stocks = await tx.stock.findMany({ where: { offerId } });
            // The same rule as by hand (`StockService.syncOfferStatus`): a backorder can be sold.
            const hasStock = stocks.some((s) => s.backorder || s.onHand > 0);
            const currentOffer = await tx.offer.findUniqueOrThrow({ where: { id: offerId } });
            if (!hasStock && currentOffer.status === 'active') {
              await tx.offer.update({
                where: { id: offerId },
                data: { status: 'out_of_stock' },
              });
            } else if (hasStock && currentOffer.status === 'out_of_stock') {
              await tx.offer.update({
                where: { id: offerId },
                data: { status: 'active' },
              });
            }
          }
          return {
            offerId,
            isNew: !existingOffer,
            priceChanged: existingOffer?.priceMinor !== BigInt(validRow.priceMinor),
          };
        });

        // The same product twice in one file: what the first row did still counts.
        const earlier = touched.get(variant.id);
        touched.set(variant.id, {
          offerId: offer.offerId,
          isNew: offer.isNew || (earlier?.isNew ?? false),
          priceChanged: offer.priceChanged || (earlier?.priceChanged ?? false),
        });
        succeededRows++;
      } catch (err: unknown) {
        errors.push({
          rowNumber: rowNum,
          sku,
          error: err instanceof Error ? err.message : String(err),
        });
      }

      if ((i + 1) % 50 === 0 || i === dataRows.length - 1) {
        await job.updateProgress(Math.round(((i + 1) / dataRows.length) * 100));
        await db.importJob.update({
          where: { id: importJobId },
          data: {
            processedRows: i + 1,
            succeededRows,
            failedRows: errors.length,
            rowErrors: (errors.length > 0 ? errors : Prisma.JsonNull) as Prisma.InputJsonValue,
          },
        });
      }
    }

    // Recalculate buybox for all variants affected by imported offers/stock
    for (const [variantId, { offerId, isNew, priceChanged }] of touched) {
      try {
        await recalculateBuybox(db, variantId);
      } catch (err: unknown) {
        log.error({ importJobId, variantId, err }, 'failed to recalculate buybox for variant');
      }
      // Search and open product pages follow this event (RV-20). It comes after the buy box, because
      // they read the winning price.
      await db.inventoryOutbox.create({
        data: {
          aggregateType: 'offer',
          aggregateId: offerId,
          eventType: isNew ? 'offer.created' : 'offer.updated',
          payload: { offerId, sellerId: targetSellerId, variantId, priceChanged },
        },
      });
    }

    // Finalize job record
    await db.importJob.update({
      where: { id: importJobId },
      data: {
        status: 'completed',
        processedRows: dataRows.length,
        succeededRows,
        failedRows: errors.length,
        rowErrors: (errors.length > 0 ? errors : Prisma.JsonNull) as Prisma.InputJsonValue,
        completedAt: new Date(),
      },
    });

    log.info(
      { importJobId, totalRows: dataRows.length, succeededRows, failedRows: errors.length },
      'bulk import job finished',
    );
  };
}
