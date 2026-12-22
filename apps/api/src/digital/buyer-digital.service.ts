import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import {
  DIGITAL_DOWNLOADS_PER_FILE,
  DIGITAL_LINK_SECONDS,
  canRefundUnused,
  refundEndsAt,
  type AccessStatus,
  type MyDigitalRefund,
  type MyDigitalFile,
  type MyDigitalItem,
  type MyDownloadLink,
  type MyLicenseKey,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { lineTitle } from '../orders/line-title.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { safeDownloadName } from './file-signature.js';

/** Newest first; a buyer with more sees them on their order pages. */
const LIST_LIMIT = 200;

const notFound = (): AppError =>
  new AppError('DIGITAL_ACCESS_NOT_FOUND', 404, { detail: 'item not found' });

interface FileVersion {
  id: string;
  rootId: string;
  version: number;
  name: string;
  mime: string;
  sizeBytes: bigint;
  storageKey: string;
  scanStatus: string;
  replacedAt: Date | null;
  /** DG-T20: the cleanup job deleted the stored copy. */
  deletedAt: Date | null;
}

/**
 * DG-T29: the files a buyer can download from an offer, by root: the newest checked version of each
 * file the seller still keeps (one version without `replaced_at`). A replacement that is still
 * being checked leaves the older checked copy in place; a removed file is gone.
 */
export function downloadableFiles(versions: readonly FileVersion[]): FileVersion[] {
  const roots = new Map<string, FileVersion[]>();
  for (const v of versions) roots.set(v.rootId, [...(roots.get(v.rootId) ?? []), v]);
  const out: FileVersion[] = [];
  for (const list of roots.values()) {
    if (!list.some((v) => v.replacedAt === null)) continue;
    const clean = list
      .filter((v) => v.scanStatus === 'clean' && v.deletedAt === null)
      .sort((a, b) => b.version - a.version)[0];
    if (clean) out.push(clean);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.rootId.localeCompare(b.rootId));
}

/** A file's year is over even before the job marks it (DG-D6). */
function statusAt(access: { status: AccessStatus; endsAt: Date | null }, now: Date): AccessStatus {
  if (access.status === 'active' && access.endsAt !== null && access.endsAt <= now) return 'ended';
  return access.status;
}

/** plan/51 DG3: what a buyer bought: "My downloads", download links and the key (DG-T13, DG-T14). */
@Injectable()
export class BuyerDigitalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly secretBox: SecretBoxService,
    private readonly payments: PaymentOperationsService,
    @Optional() private readonly buybox?: BuyboxService,
  ) {}

  async list(accountId: string, orderNumber?: string): Promise<MyDigitalItem[]> {
    const now = new Date();
    const rows = await this.prisma.digitalAccess.findMany({
      where: {
        buyerAccountId: accountId,
        ...(orderNumber ? { orderLine: { subOrder: { order: { orderNumber } } } } : {}),
      },
      include: {
        allowances: true,
        orderLine: {
          select: {
            id: true,
            offerId: true,
            subOrderId: true,
            titleSnapshot: true,
            mediaKey: true,
            subOrder: {
              select: { sellerNameSnapshot: true, order: { select: { orderNumber: true } } },
            },
          },
        },
      },
      orderBy: [{ releasedAt: 'desc' }, { orderLineId: 'asc' }, { unitNo: 'asc' }],
      take: LIST_LIMIT,
    });
    const offerIds = [
      ...new Set(rows.filter((r) => r.kind === 'file').map((r) => r.orderLine.offerId)),
    ];
    const versions =
      offerIds.length === 0
        ? []
        : await this.prisma.digitalFile.findMany({ where: { offerId: { in: offerIds } } });
    const settled = await this.settledParts([...new Set(rows.map((r) => r.orderLine.subOrderId))]);
    const filesByOffer = new Map<string, FileVersion[]>();
    for (const offerId of offerIds) {
      filesByOffer.set(offerId, downloadableFiles(versions.filter((v) => v.offerId === offerId)));
    }

    return rows.map((r) => {
      const left = new Map(r.allowances.map((a) => [a.fileRootId, a.downloadsLeft]));
      const files: MyDigitalFile[] =
        r.kind === 'file'
          ? (filesByOffer.get(r.orderLine.offerId) ?? []).map((f) => ({
              rootId: f.rootId,
              name: f.name,
              sizeBytes: Number(f.sizeBytes),
              mime: f.mime,
              downloadsLeft: left.get(f.rootId) ?? DIGITAL_DOWNLOADS_PER_FILE,
            }))
          : [];
      return {
        id: r.id,
        kind: r.kind,
        status: statusAt(r, now),
        orderNumber: r.orderLine.subOrder.order.orderNumber,
        orderLineId: r.orderLineId,
        unitNo: r.unitNo,
        title: lineTitle(r.orderLine.titleSnapshot),
        mediaKey: r.orderLine.mediaKey,
        sellerName: r.orderLine.subOrder.sellerNameSnapshot,
        releasedAt: r.releasedAt.toISOString(),
        endsAt: r.endsAt?.toISOString() ?? null,
        firstUsedAt: r.firstUsedAt?.toISOString() ?? null,
        files,
        keyShown: r.kind === 'key' && r.firstUsedAt !== null,
        canRefund: canRefundUnused(r, now) && !settled.has(r.orderLine.subOrderId),
        refundEndsAt: refundEndsAt(r.releasedAt).toISOString(),
      };
    });
  }

  /**
   * DG-T14: a 5-minute link to the newest checked version of one file. One link is one download;
   * asking again for the same file within those 5 minutes does not count again. The first download
   * is the first use (no refund after it, DG-D2). The access row is locked, so a refund and a first
   * download cannot both win (DG-T15).
   */
  async fileLink(accountId: string, accessId: string, rootId: string): Promise<MyDownloadLink> {
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const access = await this.lockOwn(tx, accessId, accountId);
      if (access.kind !== 'file') throw notFound();
      this.assertUsable(access, now);
      const line = await tx.orderLine.findUniqueOrThrow({
        where: { id: access.orderLineId },
        select: { offerId: true },
      });
      const versions = await tx.digitalFile.findMany({ where: { offerId: line.offerId, rootId } });
      if (versions.length === 0) {
        throw new AppError('DIGITAL_FILE_NOT_FOUND', 404, { detail: 'file not found' });
      }
      const file = downloadableFiles(versions)[0];
      if (!file) {
        throw new AppError('DIGITAL_FILE_NOT_READY', 409, {
          detail: 'the file has no checked version right now',
        });
      }
      const allowance = await tx.digitalDownloadAllowance.findUnique({
        where: { accessId_fileRootId: { accessId, fileRootId: rootId } },
      });
      const left = allowance?.downloadsLeft ?? DIGITAL_DOWNLOADS_PER_FILE;
      const repeat =
        allowance?.lastLinkAt != null &&
        now.getTime() - allowance.lastLinkAt.getTime() < DIGITAL_LINK_SECONDS * 1000;
      if (repeat) return { file, downloadsLeft: left };
      if (left <= 0) {
        throw new AppError('DIGITAL_DOWNLOADS_USED', 409, {
          detail: 'all downloads of this file are used',
        });
      }
      await tx.digitalDownloadAllowance.upsert({
        where: { accessId_fileRootId: { accessId, fileRootId: rootId } },
        create: { accessId, fileRootId: rootId, downloadsLeft: left - 1, lastLinkAt: now },
        update: { downloadsLeft: left - 1, lastLinkAt: now },
      });
      if (access.firstUsedAt === null) {
        await tx.digitalAccess.update({ where: { id: accessId }, data: { firstUsedAt: now } });
      }
      await tx.digitalAccessEvent.create({
        data: {
          accessId,
          kind: 'download',
          fileId: file.id,
          actorType: 'buyer',
          actorAccountId: accountId,
        },
      });
      return { file, downloadsLeft: left - 1 };
    });
    const url = await this.storage.createViewUrl(
      result.file.storageKey,
      DIGITAL_LINK_SECONDS,
      safeDownloadName(result.file.name),
    );
    return {
      url,
      expiresAt: new Date(now.getTime() + DIGITAL_LINK_SECONDS * 1000).toISOString(),
      downloadsLeft: result.downloadsLeft,
    };
  }

  /**
   * DG-T13: opens the key for its buyer only. Every view is logged; the first one is the first use
   * (no refund after it, DG-D2). The value is never logged or stored anywhere else.
   */
  async showKey(accountId: string, accessId: string): Promise<MyLicenseKey> {
    const now = new Date();
    const cipher = await this.prisma.$transaction(async (tx) => {
      const access = await this.lockOwn(tx, accessId, accountId);
      if (access.kind !== 'key' || access.licenseKeyId === null) throw notFound();
      this.assertUsable(access, now);
      const key = await tx.licenseKey.findUniqueOrThrow({
        where: { id: access.licenseKeyId },
        select: { valueEncrypted: true },
      });
      if (access.firstUsedAt === null) {
        await tx.digitalAccess.update({ where: { id: accessId }, data: { firstUsedAt: now } });
      }
      await tx.digitalAccessEvent.create({
        data: { accessId, kind: 'key_view', actorType: 'buyer', actorAccountId: accountId },
      });
      return key.valueEncrypted;
    });
    return { value: this.secretBox.decrypt(cipher) };
  }

  /**
   * DG-T15: "Refund" of unused items of one order part, at once and without the seller. The items
   * end at once; the money follows (the bank may take a few days).
   */
  async refund(accountId: string, accessIds: readonly string[]): Promise<MyDigitalRefund> {
    const now = new Date();
    const rows = await this.prisma.digitalAccess.findMany({
      where: { id: { in: [...accessIds] } },
      include: {
        orderLine: {
          select: {
            subOrderId: true,
            subOrder: { select: { order: { select: { orderNumber: true } } } },
          },
        },
      },
    });
    if (
      rows.length !== new Set(accessIds).size ||
      rows.some((r) => r.buyerAccountId !== accountId)
    ) {
      throw notFound();
    }
    const parts = new Set(rows.map((r) => r.orderLine.subOrderId));
    if (parts.size !== 1) {
      throw new AppError('VALIDATION_ERROR', 422, {
        detail: 'Refund the items of one order part at a time',
        extra: { field: 'accessIds' },
      });
    }
    const refusal = rows.some((r) => r.firstUsedAt !== null)
      ? 'used'
      : rows.some((r) => r.status !== 'active')
        ? 'status'
        : rows.some((r) => !canRefundUnused(r, now))
          ? 'window'
          : (await this.settledParts([...parts])).size > 0
            ? 'case'
            : null;
    if (refusal) {
      throw new AppError('DIGITAL_REFUND_NOT_ALLOWED', 409, {
        detail: 'These items can no longer be refunded here',
        extra: { reason: refusal },
      });
    }
    const result = await this.payments.digitalRefund(accountId, accessIds, {
      type: 'buyer',
      accountId,
    });
    if (this.buybox && result.offerIds.length > 0) {
      const offers = await this.prisma.offer.findMany({
        where: { id: { in: result.offerIds } },
        select: { variantId: true },
      });
      for (const variantId of new Set(offers.map((o) => o.variantId))) {
        await this.buybox.recalculate(variantId);
      }
    }
    const orderNumber = rows[0]?.orderLine.subOrder.order.orderNumber;
    return {
      refundId: result.refundId,
      status:
        result.outcome.status === 'failed'
          ? 'failed'
          : result.outcome.status === 'succeeded'
            ? 'succeeded'
            : 'pending',
      items: await this.list(accountId, orderNumber),
    };
  }

  /** Parts whose money is no longer held for a refund here: released, or with an open case. */
  private async settledParts(subOrderIds: readonly string[]): Promise<Set<string>> {
    if (subOrderIds.length === 0) return new Set();
    const [released, disputes, chargebacks] = await Promise.all([
      this.prisma.ledgerJournal.findMany({
        where: { type: 'release', refType: 'sub_order', refId: { in: [...subOrderIds] } },
        select: { refId: true },
      }),
      this.prisma.disputeCase.findMany({
        where: {
          subOrderId: { in: [...subOrderIds] },
          status: { in: ['opened', 'seller_response_pending', 'under_review'] },
        },
        select: { subOrderId: true },
      }),
      this.prisma.chargeback.findMany({
        where: { subOrderId: { in: [...subOrderIds] }, closedAt: null },
        select: { subOrderId: true },
      }),
    ]);
    return new Set([
      ...released.map((j) => j.refId),
      ...disputes.map((d) => d.subOrderId),
      ...chargebacks.map((c) => c.subOrderId),
    ]);
  }

  private async lockOwn(tx: Prisma.TransactionClient, accessId: string, accountId: string) {
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "digital"."access" WHERE "id" = ${accessId}::uuid FOR UPDATE`,
    );
    const access = await tx.digitalAccess.findUnique({ where: { id: accessId } });
    if (!access || access.buyerAccountId !== accountId) throw notFound();
    return access;
  }

  private assertUsable(access: { status: AccessStatus; endsAt: Date | null }, now: Date): void {
    const status = statusAt(access, now);
    if (status !== 'active') {
      throw new AppError('DIGITAL_ACCESS_ENDED', 409, {
        detail: 'this item can no longer be used',
        extra: { status },
      });
    }
  }
}
