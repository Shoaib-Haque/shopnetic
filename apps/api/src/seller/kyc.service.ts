import { Injectable, Logger } from '@nestjs/common';
import type {
  KycDocument,
  KycDocumentStatus,
  KycQueueItem,
  KycReviewRequest,
  KycStatus,
  KycSubmitRequest,
  KycUploadUrlRequest,
  KycUploadUrlResponse,
} from '@shopnetic/contracts';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import type { Prisma } from '@shopnetic/db';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { requestMeta } from '../common/request-meta.js';

@Injectable()
export class KycService {
  private readonly logger = new Logger(KycService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  async getSellerKyc(
    sellerId: string,
  ): Promise<{ kycStatus: KycStatus; documents: KycDocument[] }> {
    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
      include: {
        kycDocuments: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'Seller not found or deleted' });
    }

    const documents: KycDocument[] = seller.kycDocuments.map((d) => ({
      id: d.id,
      sellerId: d.sellerId,
      kind: d.kind,
      fileKey: d.fileKey,
      status: d.status,
      reviewedBy: d.reviewedBy,
      rejectReason: d.rejectReason,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
    }));

    return {
      kycStatus: seller.kycStatus,
      documents,
    };
  }

  async createUploadUrl(sellerId: string, req: KycUploadUrlRequest): Promise<KycUploadUrlResponse> {
    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
    });
    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'Seller not found or deleted' });
    }

    const { uploadUrl, fileKey } = await this.storage.createUploadUrl({
      ownerType: 'kyc',
      ownerId: sellerId,
      fileName: req.fileName,
      label: req.kind,
      contentType: req.contentType,
      isPrivate: true,
    });

    return {
      uploadUrl,
      fileKey,
    };
  }

  async submitDocument(
    sellerId: string,
    req: KycSubmitRequest,
    actor: Actor,
    meta?: ReturnType<typeof requestMeta>,
  ): Promise<KycDocument> {
    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
    });
    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'Seller not found or deleted' });
    }

    if (!req.fileKey.startsWith(`kyc/${sellerId}/`)) {
      throw new AppError('VALIDATION_ERROR', 400, {
        detail: 'fileKey does not match seller storage namespace',
      });
    }

    // Ensure the uploaded binary actually exists in storage
    const buffer = await this.storage.readFileBuffer(req.fileKey);
    if (!buffer || buffer.length === 0) {
      throw new AppError('VALIDATION_ERROR', 400, {
        detail: 'Uploaded document file is empty or missing from storage',
      });
    }

    const doc = await this.prisma.$transaction(async (tx) => {
      await lockSeller(tx, sellerId);
      const created = await tx.kycDocument.create({
        data: { sellerId, kind: req.kind, fileKey: req.fileKey, status: 'pending' },
      });
      // Pending again if nothing was sent yet or something was refused.
      await tx.seller.updateMany({
        where: { id: sellerId, kycStatus: { in: ['unsubmitted', 'rejected_resubmit_needed'] } },
        data: { kycStatus: 'pending' },
      });
      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'seller.kyc_document_submitted',
          targetType: 'kyc_document',
          targetId: created.id,
          after: {
            sellerId,
            kind: created.kind,
            status: created.status,
            fileKey: created.fileKey,
          },
          ...(meta?.ip ? { ip: meta.ip } : {}),
          ...(meta?.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return created;
    });

    return {
      id: doc.id,
      sellerId: doc.sellerId,
      kind: doc.kind,
      fileKey: doc.fileKey,
      status: doc.status,
      reviewedBy: doc.reviewedBy,
      rejectReason: doc.rejectReason,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  async getViewUrl(documentId: string, actor: Actor): Promise<{ viewUrl: string }> {
    const doc = await this.prisma.kycDocument.findUnique({
      where: { id: documentId },
      include: { seller: true },
    });

    if (!doc) {
      throw new AppError('KYC_DOCUMENT_NOT_FOUND', 404, { detail: 'KYC document not found' });
    }

    // Permission check: document owner or staff with SELLER_APPROVE
    if (actor.plane === 'marketplace') {
      if (doc.seller.accountId !== actor.accountId) {
        // The same answer as for an id that does not exist.
        throw new AppError('KYC_DOCUMENT_NOT_FOUND', 404, { detail: 'KYC document not found' });
      }
    } else {
      assertCan(actor, Permission.SELLER_APPROVE);
    }

    const viewUrl = await this.storage.createViewUrl(doc.fileKey, 300);
    return { viewUrl };
  }

  async listQueue(query: {
    status?: KycDocumentStatus | undefined;
    cursor?: string | undefined;
    limit?: number | undefined;
  }): Promise<{ items: KycQueueItem[]; total: number; nextCursor?: string }> {
    const take = query.limit ?? 25;
    const where = {
      ...(query.status ? { status: query.status } : {}),
    };

    const [docs, total] = await Promise.all([
      this.prisma.kycDocument.findMany({
        where,
        include: {
          seller: {
            include: { shop: true },
          },
        },
        take: take + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.kycDocument.count({ where }),
    ]);

    const hasMore = docs.length > take;
    const sliced = hasMore ? docs.slice(0, take) : docs;
    const nextCursor = hasMore ? sliced[sliced.length - 1]?.id : undefined;

    const items: KycQueueItem[] = sliced.map((d) => ({
      id: d.id,
      sellerId: d.sellerId,
      sellerLegalName: d.seller.legalName,
      sellerShopName: d.seller.shop?.displayName || null,
      sellerCountry: d.seller.country,
      kind: d.kind,
      fileKey: d.fileKey,
      status: d.status,
      rejectReason: d.rejectReason,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
    }));

    return {
      items,
      total,
      ...(nextCursor ? { nextCursor } : {}),
    };
  }

  async reviewDocument(
    documentId: string,
    body: KycReviewRequest,
    staffActor: Actor,
    meta?: ReturnType<typeof requestMeta>,
  ): Promise<KycDocument> {
    assertCan(staffActor, Permission.SELLER_APPROVE);

    const found = await this.prisma.kycDocument.findUnique({
      where: { id: documentId },
      select: { sellerId: true },
    });
    if (!found) {
      throw new AppError('KYC_DOCUMENT_NOT_FOUND', 404, { detail: 'KYC document not found' });
    }

    const nextStatus: KycDocumentStatus =
      body.decision === 'verify' ? 'verified' : 'rejected_resubmit_needed';
    const rejectReason = body.decision === 'reject' ? (body.rejectReason ?? null) : null;

    // One review of a seller at a time: the seller's status is worked out from all documents, so two
    // staff members reviewing two of them at once would each miss the other's answer (RV-22).
    const updatedDoc = await this.prisma.$transaction(async (tx) => {
      await lockSeller(tx, found.sellerId);
      const doc = await tx.kycDocument.findUniqueOrThrow({ where: { id: documentId } });
      const updated = await tx.kycDocument.update({
        where: { id: documentId },
        data: {
          status: nextStatus,
          reviewedBy: staffActor.accountId,
          rejectReason,
        },
      });

      // Recalculate seller's overall kycStatus across all required document kinds
      const allDocs = await tx.kycDocument.findMany({
        where: { sellerId: doc.sellerId },
        orderBy: { createdAt: 'desc' },
      });

      // Group by kind to get the latest status for each kind
      const latestByKind = new Map<string, KycDocumentStatus>();
      for (const d of allDocs) {
        if (!latestByKind.has(d.kind)) {
          latestByKind.set(d.kind, d.status);
        }
      }

      const requiredKinds = ['government_id', 'business_registration', 'tax_id'] as const;
      const statuses = requiredKinds.map((k) => latestByKind.get(k));

      let sellerKycStatus: KycStatus = 'unsubmitted';
      if (statuses.every((s) => s === 'verified')) {
        sellerKycStatus = 'verified';
      } else if (statuses.some((s) => s === 'rejected_resubmit_needed')) {
        sellerKycStatus = 'rejected_resubmit_needed';
      } else if (statuses.some((s) => s === 'pending' || s === 'verified')) {
        sellerKycStatus = 'pending';
      }

      await tx.seller.update({
        where: { id: doc.sellerId },
        data: { kycStatus: sellerKycStatus },
      });

      await this.audit.record(
        {
          actorAccountId: staffActor.accountId,
          action:
            body.decision === 'verify'
              ? 'seller.kyc_document_verified'
              : 'seller.kyc_document_rejected',
          targetType: 'kyc_document',
          targetId: doc.id,
          before: {
            status: doc.status,
            rejectReason: doc.rejectReason,
          },
          after: {
            status: updated.status,
            rejectReason: updated.rejectReason,
            sellerKycStatus,
          },
          ...(body.decision === 'reject' && body.rejectReason ? { reason: body.rejectReason } : {}),
          ...(meta?.ip ? { ip: meta.ip } : {}),
          ...(meta?.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return updated;
    });

    return {
      id: updatedDoc.id,
      sellerId: updatedDoc.sellerId,
      kind: updatedDoc.kind,
      fileKey: updatedDoc.fileKey,
      status: updatedDoc.status,
      reviewedBy: updatedDoc.reviewedBy,
      rejectReason: updatedDoc.rejectReason,
      createdAt: updatedDoc.createdAt.toISOString(),
      updatedAt: updatedDoc.updatedAt.toISOString(),
    };
  }
}

async function lockSeller(tx: Prisma.TransactionClient, sellerId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "seller"."seller" WHERE "id" = ${sellerId}::uuid FOR UPDATE`;
}
