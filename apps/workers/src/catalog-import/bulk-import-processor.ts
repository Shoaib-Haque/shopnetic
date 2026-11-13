import type { Job } from 'bullmq';
import type { BulkImportJob } from '@shopnetic/events';
import { parseCsv, csvOfferRowSchema, type BulkImportRowError } from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import type { BulkImportStorageDriver } from './bulk-import-storage.js';
import { recalculateBuybox, type BuyboxRecalculateDb } from './recalculate-buybox.js';

const log = createLogger({ service: 'bulk-import-processor' });

export interface BulkImportTx {
  offer: {
    findFirst: (args: {
      where: { sellerId: string; variantId: string; deletedAt: null };
    }) => Promise<{ id: string } | null>;
    create: (args: { data: Record<string, unknown> }) => Promise<{ id: string }>;
    update: (args: { where: { id: string }; data: Record<string, unknown> }) => Promise<unknown>;
    findUniqueOrThrow: (args: { where: { id: string } }) => Promise<{ id: string; status: string }>;
  };
  stock: {
    upsert: (args: {
      where: { offerId_warehouseId: { offerId: string; warehouseId: string } };
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    }) => Promise<unknown>;
    findMany: (args: {
      where: { offerId: string };
    }) => Promise<Array<{ onHand: number; reserved: number }>>;
  };
}

export type BulkImportDb = {
  importJob: {
    findUnique: (args: { where: { id: string } }) => Promise<{
      id: string;
      status: string;
      sellerId?: string | null;
    } | null>;
    update: (args: { where: { id: string }; data: Record<string, unknown> }) => Promise<unknown>;
  };
  warehouse: {
    findMany: (args: {
      where: { sellerId: string; deletedAt: null };
      select: { id: true; name: true; isDefault: true };
    }) => Promise<Array<{ id: string; name: string; isDefault: boolean }>>;
  };
  variant: {
    findMany: (args: {
      where: { skuCode: { in: string[] }; deletedAt: null };
      select: {
        id: true;
        skuCode: true;
        status: true;
        product: { select: { id: true; status: true; deletedAt: true } };
      };
    }) => Promise<
      Array<{
        id: string;
        skuCode: string | null;
        status: string;
        product: { id: string; status: string; deletedAt: Date | null } | null;
      }>
    >;
  };
  $transaction: <T>(fn: (tx: BulkImportTx) => Promise<T>) => Promise<T>;
} & BuyboxRecalculateDb;

export type BulkImportJobContext = Pick<Job<BulkImportJob>, 'data' | 'updateProgress'>;

export function processBulkImportJob(
  prisma: BulkImportDb,
  storage: BulkImportStorageDriver,
): (job: BulkImportJobContext) => Promise<void> {
  return async (job: Job<BulkImportJob>): Promise<void> => {
    const { importJobId, fileKey, sellerId } = job.data;
    log.info({ importJobId, fileKey, sellerId }, 'starting bulk import job');

    const importJob = await prisma.importJob.findUnique({
      where: { id: importJobId },
    });
    if (!importJob || importJob.status === 'completed' || importJob.status === 'failed') {
      log.warn({ importJobId, status: importJob?.status }, 'job already resolved or not found');
      return;
    }

    await prisma.importJob.update({
      where: { id: importJobId },
      data: { status: 'processing' },
    });

    const fileBuffer = await storage.readBuffer(fileKey);
    if (!fileBuffer) {
      log.error({ importJobId, fileKey }, 'failed to read import file from storage');
      const rowErrors: BulkImportRowError[] = [
        { rowNumber: 1, error: 'Failed to read file from storage' },
      ];
      await prisma.importJob.update({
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
      await prisma.importJob.update({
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
      await prisma.importJob.update({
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
    const warehouses = await prisma.warehouse.findMany({
      where: { sellerId: targetSellerId, deletedAt: null },
      select: { id: true, name: true, isDefault: true },
    });
    const warehouseMap = new Map(warehouses.map((w) => [w.name.toLowerCase().trim(), w.id]));
    const defaultWarehouseId = warehouses.find((w) => w.isDefault)?.id ?? warehouses[0]?.id;

    // Pre-fetch variants in file
    const skus = Array.from(new Set(dataRows.map((r) => r[skuIdx]?.trim()).filter(Boolean)));
    const variants = await prisma.variant.findMany({
      where: { skuCode: { in: skus as string[] }, deletedAt: null },
      select: {
        id: true,
        skuCode: true,
        status: true,
        product: { select: { id: true, status: true, deletedAt: true } },
      },
    });
    const variantMap = new Map(variants.map((v) => [v.skuCode!, v]));

    const errors: BulkImportRowError[] = [];
    let succeededRows = 0;
    const affectedVariantIds = new Set<string>();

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

        const initialStatus = validRow.initialStock > 0 ? 'active' : 'out_of_stock';

        // Partial failure & Idempotent Upsert
        await prisma.$transaction(async (tx) => {
          const existingOffer = await tx.offer.findFirst({
            where: {
              sellerId: targetSellerId,
              variantId: variant.id,
              deletedAt: null,
            },
          });

          let offerId: string;
          if (existingOffer) {
            offerId = existingOffer.id;
            await tx.offer.update({
              where: { id: existingOffer.id },
              data: {
                priceMinor: BigInt(validRow.priceMinor),
                currency: validRow.currency,
                condition: validRow.condition,
                conditionNotes: validRow.conditionNotes ?? null,
                handlingDays: validRow.handlingDays,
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
                handlingDays: validRow.handlingDays,
                minQty: validRow.minQty,
                maxQty: validRow.maxQty ?? null,
                status: initialStatus,
              },
            });
            offerId = created.id;
          }

          if (assignedWarehouseId && validRow.initialStock >= 0) {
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
            const totalAvailable = stocks.reduce(
              (sum, s) => sum + Math.max(0, s.onHand - s.reserved),
              0,
            );
            const currentOffer = await tx.offer.findUniqueOrThrow({ where: { id: offerId } });
            if (totalAvailable === 0 && currentOffer.status === 'active') {
              await tx.offer.update({
                where: { id: offerId },
                data: { status: 'out_of_stock' },
              });
            } else if (totalAvailable > 0 && currentOffer.status === 'out_of_stock') {
              await tx.offer.update({
                where: { id: offerId },
                data: { status: 'active' },
              });
            }
          }
        });

        affectedVariantIds.add(variant.id);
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
        await prisma.importJob.update({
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
    for (const variantId of affectedVariantIds) {
      try {
        await recalculateBuybox(prisma, variantId);
      } catch (err: unknown) {
        log.error({ importJobId, variantId, err }, 'failed to recalculate buybox for variant');
      }
    }

    // Finalize job record
    await prisma.importJob.update({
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
