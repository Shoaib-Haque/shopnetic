import { randomUUID } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { BuyboxService } from '../inventory/buybox.service.js';
import { z } from 'zod';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  DIGITAL_LINK_SECONDS,
  DIGITAL_MAX_FILES_PER_OFFER,
  DIGITAL_STORAGE_PREFIX,
  digitalFileProblem,
  digitalOfferSellable,
  digitalReviewState,
  keyLast4,
  parseLicenseKeyLines,
  type AddLicenseKeysResult,
  type AdminDigitalOfferListQuery,
  type DigitalFile,
  type DigitalFileLink,
  type DigitalOffer,
  type DigitalReviewRequest,
  type DigitalUploadUrlRequest,
  type DigitalUploadUrlResponse,
  type LicenseKeyCounts,
  type LicenseKeyList,
  type LicenseKeyListQuery,
  type ProductKind,
  type RegisterDigitalFileRequest,
  type SellerWithShop,
} from '@shopnetic/contracts';
import type { DigitalFile as DigitalFileRow, Prisma } from '@shopnetic/db';
import { digitalOfferStock, refreshDigitalOfferStatus } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { AuditService } from '../audit/audit.service.js';
import { auditRecordFor } from '../audit/audit-record-for.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SellerService } from '../seller/seller.service.js';
import { StorageService } from '../storage/storage.service.js';
import { bytesMatchExtension, extensionOf, safeDownloadName } from './file-signature.js';
import { ownSellerWhere } from '../seller/acting-seller.js';

const titleSchema = z.record(z.string()).catch({});

/** Purpose of the keyed hash that finds duplicate keys (plan/51 DG-T6). */
const KEY_HASH_PURPOSE = 'license-key';

interface OwnOffer {
  id: string;
  sellerId: string;
  kind: Exclude<ProductKind, 'physical'>;
}

function fileView(row: DigitalFileRow): DigitalFile {
  return {
    id: row.id,
    rootId: row.rootId,
    version: row.version,
    name: row.name,
    mime: row.mime,
    sizeBytes: Number(row.sizeBytes),
    scanStatus: row.scanStatus,
    scannedAt: row.scannedAt ? row.scannedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function offerNotFound(): AppError {
  return new AppError('DIGITAL_OFFER_NOT_FOUND', 404, { detail: 'digital offer not found' });
}

function fileInvalid(detail: string): AppError {
  return new AppError('DIGITAL_FILE_INVALID', 422, { detail });
}

/**
 * plan/51 DG1: staff allow sellers, sellers prepare files and licence keys, staff review them.
 * A key value is encrypted here and never leaves this service except as its last 4 characters.
 */
@Injectable()
export class DigitalService {
  private readonly record: ReturnType<typeof auditRecordFor>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly secretBox: SecretBoxService,
    private readonly sellers: SellerService,
    audit: AuditService,
    @Optional() private readonly buybox?: BuyboxService,
  ) {
    this.record = auditRecordFor(audit, 'digital');
  }

  /**
   * The offer's status rule (DG-T28), then its buy box: a digital offer can win it once it can be
   * sold (plan/51 DG-T8).
   */
  private async refreshOffer(tx: Prisma.TransactionClient, offerId: string): Promise<void> {
    await refreshDigitalOfferStatus(tx, offerId);
    if (!this.buybox) return;
    const offer = await tx.offer.findUnique({
      where: { id: offerId },
      select: { variantId: true },
    });
    if (offer) await this.buybox.recalculate(offer.variantId, tx);
  }

  // ── Seller ─────────────────────────────────────────────────────────────────

  /** The actor's approved shop, with the shop-scoped digital permission. */
  private async sellerOf(actor: Actor): Promise<{ id: string; allowed: boolean }> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true, status: true, deletedAt: true, digitalAllowedAt: true },
    });
    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'seller not found' });
    }
    if (seller.status !== 'approved') {
      throw new AppError('SELLER_NOT_APPROVED', 403, { detail: 'seller is not approved' });
    }
    assertCan(actor, Permission.SELLER_DIGITAL_MANAGE, { sellerId: seller.id });
    return { id: seller.id, allowed: seller.digitalAllowedAt !== null };
  }

  /** Writes need the staff switch on (DG-D4); reads stay open so a seller sees what exists. */
  private async writableSeller(actor: Actor): Promise<string> {
    const seller = await this.sellerOf(actor);
    if (!seller.allowed) {
      throw new AppError('DIGITAL_NOT_ALLOWED', 403, {
        detail: 'this seller may not sell digital goods',
      });
    }
    return seller.id;
  }

  private async digitalOffer(offerId: string): Promise<OwnOffer | null> {
    const offer = await this.prisma.offer.findUnique({
      where: { id: offerId },
      select: { id: true, sellerId: true, variantId: true, deletedAt: true },
    });
    if (!offer || offer.deletedAt) return null;
    const variant = await this.prisma.variant.findUnique({
      where: { id: offer.variantId },
      select: { product: { select: { kind: true } } },
    });
    const kind = variant?.product.kind;
    if (kind === undefined || kind === 'physical') return null;
    return { id: offer.id, sellerId: offer.sellerId, kind };
  }

  private async ownOffer(sellerId: string, offerId: string): Promise<OwnOffer> {
    const offer = await this.digitalOffer(offerId);
    if (!offer || offer.sellerId !== sellerId) throw offerNotFound();
    return offer;
  }

  private static assertKind(offer: OwnOffer, kind: OwnOffer['kind']): void {
    if (offer.kind !== kind) {
      throw new AppError('DIGITAL_WRONG_KIND', 409, {
        detail: kind === 'digital_file' ? 'this offer sells keys' : 'this offer sells files',
      });
    }
  }

  async sellerOffer(actor: Actor, offerId: string): Promise<DigitalOffer> {
    const seller = await this.sellerOf(actor);
    await this.ownOffer(seller.id, offerId);
    return this.offerView(offerId);
  }

  async createUploadUrl(
    actor: Actor,
    offerId: string,
    body: DigitalUploadUrlRequest,
  ): Promise<DigitalUploadUrlResponse> {
    const sellerId = await this.writableSeller(actor);
    const offer = await this.ownOffer(sellerId, offerId);
    DigitalService.assertKind(offer, 'digital_file');
    if (body.replacesFileId) {
      await this.liveFile(offerId, body.replacesFileId);
    } else {
      await this.assertRoomForFile(this.prisma, offerId);
    }
    return this.storage.createDigitalUploadUrl(offerId, body.name, body.mime);
  }

  private async liveFile(offerId: string, fileId: string): Promise<DigitalFileRow> {
    const file = await this.prisma.digitalFile.findFirst({
      where: { id: fileId, offerId, replacedAt: null },
    });
    if (!file) {
      throw new AppError('DIGITAL_FILE_NOT_FOUND', 404, { detail: 'file not found' });
    }
    return file;
  }

  private async assertRoomForFile(db: Prisma.TransactionClient, offerId: string): Promise<void> {
    const live = await db.digitalFile.count({ where: { offerId, replacedAt: null } });
    if (live >= DIGITAL_MAX_FILES_PER_OFFER) {
      throw new AppError('DIGITAL_FILE_LIMIT', 409, {
        detail: `an offer has at most ${DIGITAL_MAX_FILES_PER_OFFER} files`,
      });
    }
  }

  /**
   * Saves an uploaded file as waiting for the virus check (DG-P6). The size and the first bytes
   * are read from storage, so a client cannot lie about them.
   */
  async registerFile(
    actor: Actor,
    offerId: string,
    body: RegisterDigitalFileRequest,
  ): Promise<DigitalFile> {
    const sellerId = await this.writableSeller(actor);
    const offer = await this.ownOffer(sellerId, offerId);
    DigitalService.assertKind(offer, 'digital_file');
    if (!body.fileKey.startsWith(`${DIGITAL_STORAGE_PREFIX}${offerId}/`)) {
      throw fileInvalid('the file was not uploaded for this offer');
    }
    const ext = extensionOf(body.name);
    if (extensionOf(body.fileKey) !== ext) {
      throw fileInvalid('the uploaded file does not match the name');
    }
    const existing = await this.prisma.digitalFile.findUnique({
      where: { storageKey: body.fileKey },
      select: { id: true },
    });
    if (existing) throw fileInvalid('this upload is already saved');
    const size = await this.storage.fileSize(body.fileKey);
    if (size === null) {
      throw new AppError('DIGITAL_FILE_NOT_FOUND', 404, { detail: 'the upload was not found' });
    }
    if (digitalFileProblem({ name: body.name, mime: body.mime, sizeBytes: size }) !== null) {
      throw fileInvalid('file type or size not allowed');
    }
    const header = await this.storage.readHeaderBytes(body.fileKey, 16);
    if (!header || !bytesMatchExtension(ext, header)) {
      throw fileInvalid('the file content does not match its type');
    }
    const sha256 = await this.storage.sha256OfFile(body.fileKey);

    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM inventory.offer WHERE id = ${offerId}::uuid FOR UPDATE`;
      let rootId: string | null = null;
      let version = 1;
      if (body.replacesFileId) {
        const old = await tx.digitalFile.findFirst({
          where: { id: body.replacesFileId, offerId, replacedAt: null },
        });
        if (!old) throw new AppError('DIGITAL_FILE_NOT_FOUND', 404, { detail: 'file not found' });
        rootId = old.rootId;
        version = old.version + 1;
        // The old version stays for buyers until the new one is clean (DG-P7, DG3).
        await tx.digitalFile.update({ where: { id: old.id }, data: { replacedAt: new Date() } });
      } else {
        await this.assertRoomForFile(tx, offerId);
      }
      const id = randomUUID();
      const saved = await tx.digitalFile.create({
        data: {
          id,
          offerId,
          // A new file's root is itself.
          rootId: rootId ?? id,
          version,
          name: body.name,
          storageKey: body.fileKey,
          mime: body.mime.toLowerCase(),
          sizeBytes: BigInt(size),
          sha256,
        },
      });
      await this.refreshOffer(tx, offerId);
      return saved;
    });
    return fileView(row);
  }

  /** Takes a file off the offer. With no buyers yet it is deleted at once (DG-P8 later in DG4). */
  async removeFile(actor: Actor, offerId: string, fileId: string): Promise<void> {
    const sellerId = await this.writableSeller(actor);
    const offer = await this.ownOffer(sellerId, offerId);
    DigitalService.assertKind(offer, 'digital_file');
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const done = await tx.digitalFile.updateMany({
        where: { id: fileId, offerId, replacedAt: null },
        data: { replacedAt: now, deleteAfter: now },
      });
      if (done.count === 0) {
        throw new AppError('DIGITAL_FILE_NOT_FOUND', 404, { detail: 'file not found' });
      }
      await this.refreshOffer(tx, offerId);
    });
  }

  async addKeys(actor: Actor, offerId: string, text: string): Promise<AddLicenseKeysResult> {
    const sellerId = await this.writableSeller(actor);
    const offer = await this.ownOffer(sellerId, offerId);
    DigitalService.assertKind(offer, 'digital_key');
    const parsed = parseLicenseKeyLines(text);
    if (!parsed.ok) {
      throw new AppError('DIGITAL_KEYS_INVALID', 422, {
        detail: parsed.reason === 'empty' ? 'no key in the text' : 'at most 1,000 keys at a time',
      });
    }
    const hashed = parsed.keys.map((k) => ({
      ...k,
      hash: this.secretBox.keyedHash(KEY_HASH_PURPOSE, k.value),
    }));

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM inventory.offer WHERE id = ${offerId}::uuid FOR UPDATE`;
      const known = await tx.licenseKey.findMany({
        where: { offerId, valueHash: { in: hashed.map((k) => k.hash) } },
        select: { valueHash: true },
      });
      const seen = new Set(known.map((k) => k.valueHash));
      const duplicates: AddLicenseKeysResult['duplicates'] = [];
      const fresh: Prisma.LicenseKeyCreateManyInput[] = [];
      for (const k of hashed) {
        if (seen.has(k.hash)) {
          duplicates.push({ line: k.line, last4: keyLast4(k.value) });
          continue;
        }
        seen.add(k.hash);
        fresh.push({
          offerId,
          valueEncrypted: this.secretBox.encrypt(k.value),
          valueHash: k.hash,
          last4: keyLast4(k.value),
        });
      }
      if (fresh.length > 0) await tx.licenseKey.createMany({ data: fresh });
      await this.refreshOffer(tx, offerId);
      return { added: fresh.length, duplicates, tooLong: parsed.tooLong };
    });
  }

  async listKeys(
    actor: Actor,
    offerId: string,
    query: LicenseKeyListQuery,
  ): Promise<LicenseKeyList> {
    const seller = await this.sellerOf(actor);
    const offer = await this.ownOffer(seller.id, offerId);
    DigitalService.assertKind(offer, 'digital_key');
    const rows = await this.prisma.licenseKey.findMany({
      where: { offerId, ...(query.status ? { status: query.status } : {}) },
      select: { id: true, last4: true, status: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, query.limit);
    return {
      items: page.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
      counts: await this.keyCounts(offerId),
      nextCursor: rows.length > query.limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  async withdrawKey(actor: Actor, offerId: string, keyId: string): Promise<void> {
    const sellerId = await this.writableSeller(actor);
    const offer = await this.ownOffer(sellerId, offerId);
    DigitalService.assertKind(offer, 'digital_key');
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.licenseKey.updateMany({
        where: { id: keyId, offerId, status: 'free' },
        data: { status: 'withdrawn', withdrawnAt: new Date() },
      });
      if (done.count === 0) {
        const exists = await tx.licenseKey.count({ where: { id: keyId, offerId } });
        throw exists
          ? new AppError('DIGITAL_KEY_NOT_FREE', 409, {
              detail: 'only a free key can be withdrawn',
            })
          : new AppError('DIGITAL_KEY_NOT_FOUND', 404, { detail: 'key not found' });
      }
      await this.refreshOffer(tx, offerId);
    });
  }

  // ── Staff ──────────────────────────────────────────────────────────────────

  /** DG-D4, DG-T7: switching off stops new digital products and offers only. */
  async setSellerDigital(
    sellerId: string,
    allowed: boolean,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<SellerWithShop> {
    const before = await this.prisma.seller.findUnique({
      where: { id: sellerId },
      select: { id: true, deletedAt: true, digitalAllowedAt: true },
    });
    if (!before || before.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: `seller ${sellerId} not found` });
    }
    if ((before.digitalAllowedAt !== null) !== allowed) {
      await this.prisma.seller.update({
        where: { id: sellerId },
        data: allowed
          ? { digitalAllowedAt: new Date(), digitalAllowedBy: actor.accountId }
          : { digitalAllowedAt: null, digitalAllowedBy: null },
      });
      await this.record(
        actor,
        allowed ? 'seller.digital_allowed' : 'seller.digital_disallowed',
        sellerId,
        meta,
        { before: { digitalAllowed: !allowed }, after: { digitalAllowed: allowed } },
      );
    }
    return this.sellers.get(sellerId);
  }

  async adminList(
    query: AdminDigitalOfferListQuery,
  ): Promise<{ items: DigitalOffer[]; nextCursor: string | null }> {
    const reviewWhere: Prisma.OfferWhereInput =
      query.review === 'approved'
        ? { digitalApprovedAt: { not: null } }
        : query.review === 'waiting'
          ? { digitalApprovedAt: null, digitalReviewNote: null }
          : query.review === 'not_approved'
            ? { digitalApprovedAt: null, digitalReviewNote: { not: null } }
            : {};
    const digitalVariants = await this.prisma.variant.findMany({
      where: { product: { kind: { not: 'physical' } } },
      select: { id: true },
    });
    const rows = await this.prisma.offer.findMany({
      where: {
        deletedAt: null,
        variantId: { in: digitalVariants.map((v) => v.id) },
        ...reviewWhere,
      },
      select: { id: true },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, query.limit);
    return {
      items: await Promise.all(page.map((r) => this.offerView(r.id))),
      nextCursor: rows.length > query.limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  async adminOffer(offerId: string): Promise<DigitalOffer> {
    if (!(await this.digitalOffer(offerId))) throw offerNotFound();
    return this.offerView(offerId);
  }

  /** DG-P7: staff open a clean file with a 5-minute link; each opening is in the audit log. */
  async adminFileLink(fileId: string, actor: Actor, meta: RequestMeta): Promise<DigitalFileLink> {
    const file = await this.prisma.digitalFile.findUnique({ where: { id: fileId } });
    if (!file) throw new AppError('DIGITAL_FILE_NOT_FOUND', 404, { detail: 'file not found' });
    if (file.scanStatus !== 'clean') {
      throw new AppError('DIGITAL_FILE_NOT_CLEAN', 409, {
        detail: 'the file has not passed the virus check',
      });
    }
    const url = await this.storage.createViewUrl(
      file.storageKey,
      DIGITAL_LINK_SECONDS,
      safeDownloadName(file.name),
    );
    await this.record(actor, 'digital.file_opened', file.id, meta, {
      after: { offerId: file.offerId, name: file.name, version: file.version },
    });
    return {
      url,
      expiresAt: new Date(Date.now() + DIGITAL_LINK_SECONDS * 1000).toISOString(),
    };
  }

  /** DG-T28: approve needs something to sell; reject keeps the offer off sale with a note. */
  async review(
    offerId: string,
    body: DigitalReviewRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<DigitalOffer> {
    const offer = await this.digitalOffer(offerId);
    if (!offer) throw offerNotFound();
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM inventory.offer WHERE id = ${offerId}::uuid FOR UPDATE`;
      const current = await tx.offer.findUniqueOrThrow({
        where: { id: offerId },
        select: { updatedAt: true },
      });
      if (current.updatedAt.toISOString() !== body.expectedUpdatedAt) {
        throw new AppError('CONFLICT', 409, { detail: 'the offer changed; reload and try again' });
      }
      if (body.decision === 'approve') {
        const stock = await digitalOfferStock(tx, offerId);
        if (!digitalOfferSellable(offer.kind, stock)) {
          throw new AppError('DIGITAL_REVIEW_NOT_READY', 409, {
            detail:
              offer.kind === 'digital_file'
                ? 'needs a clean file and none waiting or refused'
                : 'needs a free key',
          });
        }
      }
      await tx.offer.update({
        where: { id: offerId },
        data:
          body.decision === 'approve'
            ? {
                digitalApprovedAt: new Date(),
                digitalApprovedBy: actor.accountId,
                digitalReviewNote: null,
              }
            : { digitalApprovedAt: null, digitalApprovedBy: null, digitalReviewNote: body.note },
      });
      await this.refreshOffer(tx, offerId);
    });
    await this.record(
      actor,
      body.decision === 'approve' ? 'digital.offer_approved' : 'digital.offer_rejected',
      offerId,
      meta,
      { after: body.decision === 'approve' ? { approved: true } : { note: body.note } },
    );
    return this.offerView(offerId);
  }

  // ── Views ──────────────────────────────────────────────────────────────────

  private async keyCounts(offerId: string): Promise<LicenseKeyCounts> {
    const groups = await this.prisma.licenseKey.groupBy({
      by: ['status'],
      where: { offerId },
      _count: { _all: true },
    });
    const counts: LicenseKeyCounts = { free: 0, held: 0, sold: 0, withdrawn: 0 };
    for (const g of groups) counts[g.status] = g._count._all;
    return counts;
  }

  private async offerView(offerId: string): Promise<DigitalOffer> {
    const offer = await this.prisma.offer.findUniqueOrThrow({ where: { id: offerId } });
    const [variant, seller, files, keys] = await Promise.all([
      this.prisma.variant.findUniqueOrThrow({
        where: { id: offer.variantId },
        select: { skuCode: true, product: { select: { id: true, titleI18n: true, kind: true } } },
      }),
      this.prisma.seller.findUniqueOrThrow({
        where: { id: offer.sellerId },
        select: { legalName: true, shop: { select: { displayName: true } } },
      }),
      this.prisma.digitalFile.findMany({
        where: { offerId, replacedAt: null },
        orderBy: { createdAt: 'asc' },
      }),
      this.keyCounts(offerId),
    ]);
    const kind = variant.product.kind;
    if (kind === 'physical') throw offerNotFound();
    const cleanFiles = files.filter((f) => f.scanStatus === 'clean').length;
    return {
      offerId,
      productId: variant.product.id,
      productTitle: titleSchema.parse(variant.product.titleI18n),
      productKind: kind,
      sellerId: offer.sellerId,
      shopName: seller.shop?.displayName ?? seller.legalName,
      skuCode: variant.skuCode ?? '',
      status: offer.status,
      review: digitalReviewState({
        approvedAt: offer.digitalApprovedAt,
        reviewNote: offer.digitalReviewNote,
      }),
      reviewNote: offer.digitalReviewNote,
      approvedAt: offer.digitalApprovedAt ? offer.digitalApprovedAt.toISOString() : null,
      sellable: digitalOfferSellable(kind, {
        cleanFiles,
        otherFiles: files.length - cleanFiles,
        freeKeys: keys.free,
      }),
      files: files.map(fileView),
      keys,
      updatedAt: offer.updatedAt.toISOString(),
    };
  }
}
