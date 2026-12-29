import { DomainEvent } from '@shopnetic/events';
import type { DigitalFileRefusedPayload } from '@shopnetic/contracts';
import type { PrismaClient } from '@shopnetic/db';
import { refreshDigitalOfferStatus, writeOfferUpdated } from '@shopnetic/payments';
import { recalculateBuybox } from '../catalog-import/recalculate-buybox.js';
import type { FileScanner } from './clamd.js';
import type { OpenStoredFile } from './digital-storage.js';

export const DIGITAL_SCAN_QUEUE_NAME = 'digital-file-scan';
export const DIGITAL_SCAN_SCHEDULER_ID = 'digital-file-scan-every-minute';
/** Files checked per run; a 500 MB file takes a while. */
const BATCH = 3;

export interface ScanLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface ScanRunResult {
  clean: number;
  refused: number;
  skipped: 'no_scanner' | 'scanner_down' | null;
}

/**
 * plan/51 DG-P6, DG-T20: checks waiting files with our own virus scanner. Without a scanner, or
 * while it is down, files stay "Being checked" and nothing else stops (F4). A refused file tells
 * the seller (DG-T21). Each file's verdict and the offer status change in one transaction.
 */
export async function sweepDigitalFileScans(deps: {
  prisma: PrismaClient;
  scanner: FileScanner | null;
  openFile: OpenStoredFile;
  logger: ScanLogger;
}): Promise<ScanRunResult> {
  const result: ScanRunResult = { clean: 0, refused: 0, skipped: null };
  if (!deps.scanner) return { ...result, skipped: 'no_scanner' };
  const waiting = await deps.prisma.digitalFile.findMany({
    where: { scanStatus: 'waiting', replacedAt: null },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
    select: { id: true, storageKey: true, offerId: true, name: true },
  });
  for (const file of waiting) {
    const stream = await deps.openFile(file.storageKey);
    let verdict: 'clean' | 'refused';
    if (!stream) {
      deps.logger.warn({ fileId: file.id }, 'digital file missing in storage; refused');
      verdict = 'refused';
    } else {
      try {
        const scan = await deps.scanner.scan(stream);
        verdict = scan.verdict === 'clean' ? 'clean' : 'refused';
        if (scan.verdict === 'infected') {
          deps.logger.warn({ fileId: file.id, signature: scan.signature }, 'digital file infected');
        }
      } catch (err) {
        deps.logger.warn(
          { fileId: file.id, err: err instanceof Error ? err.message : String(err) },
          'virus scanner unavailable; files stay waiting',
        );
        return { ...result, skipped: 'scanner_down' };
      }
    }
    try {
      const changed = await deps.prisma.$transaction(async (tx) => {
        const done = await tx.digitalFile.updateMany({
          where: { id: file.id, scanStatus: 'waiting' },
          data: { scanStatus: verdict, scannedAt: new Date() },
        });
        if (done.count === 0) return false;
        if (verdict === 'refused') {
          const offer = await tx.offer.findUniqueOrThrow({
            where: { id: file.offerId },
            select: { sellerId: true },
          });
          const seller = await tx.seller.findUniqueOrThrow({
            where: { id: offer.sellerId },
            select: { accountId: true },
          });
          const payload: DigitalFileRefusedPayload = {
            accountId: seller.accountId,
            sellerId: offer.sellerId,
            offerId: file.offerId,
            fileId: file.id,
            fileName: file.name,
          };
          await tx.sellerOutbox.create({
            data: {
              aggregateType: 'digital_file',
              aggregateId: file.id,
              eventType: DomainEvent.DIGITAL_FILE_REFUSED,
              payload,
            },
          });
        }
        await refreshDigitalOfferStatus(tx, file.offerId);
        return true;
      });
      if (changed) {
        result[verdict] += 1;
        // plan/51 DG-T8: a file that passes can put the offer back on sale; its buy box follows.
        const offer = await deps.prisma.offer.findUnique({
          where: { id: file.offerId },
          select: { variantId: true, sellerId: true },
        });
        if (offer) {
          await recalculateBuybox(deps.prisma, offer.variantId);
          // Again after the buy box, which search reads (plan/51 DG-T38).
          await writeOfferUpdated(deps.prisma, {
            offerId: file.offerId,
            sellerId: offer.sellerId,
            variantId: offer.variantId,
            statusChanged: false,
          });
        }
      }
    } catch (err) {
      // The file stays "Being checked" and is tried again; the others go on.
      deps.logger.error({ err, fileId: file.id }, 'digital file check could not be saved');
    }
  }
  if (result.clean + result.refused > 0) deps.logger.info({ ...result }, 'digital files checked');
  return result;
}
