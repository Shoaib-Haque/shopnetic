import { Injectable } from '@nestjs/common';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  documentKindSchema,
  packingSlipSchema,
  type DocumentBuyer,
  type DocumentDownload,
  type DocumentParcelStatus,
  type DocumentView,
  type PackingSlip,
} from '@shopnetic/contracts';
import type { Prisma } from '@shopnetic/db';
import { packingSlipPdf } from '@shopnetic/documents';
import { documentMessages } from '@shopnetic/i18n';
import { AppError } from '../common/app-error.js';
import { isRecord } from '../common/is-record.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { boxSelect, boxItems, type BoxRow } from './box-view.js';
import { lineTitle } from './line-title.js';
import { assertMemberCan, ownSellerWhere } from '../seller/acting-seller.js';

export interface ParcelDocumentsSummary {
  documents: DocumentView[];
  documentStatus: DocumentParcelStatus;
}

const slipInclude = {
  parcels: { orderBy: { boxNo: 'asc' }, select: { ...boxSelect, parcelCode: true } },
  lines: { orderBy: { id: 'asc' }, select: { titleSnapshot: true, qty: true } },
} satisfies Prisma.SubOrderInclude;

const SLIP_FORBIDDEN_STATUSES = new Set(['pending', 'cancelled']);

function nonEmpty(v: unknown, fallback = '—'): string {
  if (typeof v !== 'string') return fallback;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function toShipTo(rawAddress: unknown): DocumentBuyer {
  const addr = isRecord(rawAddress) ? rawAddress : {};
  const rawCountry =
    typeof addr['country'] === 'string' ? addr['country'].trim().toUpperCase() : '';
  const line2Raw = typeof addr['line2'] === 'string' ? addr['line2'].trim() : '';
  return {
    name: nonEmpty(addr['fullName'] ?? addr['name']),
    line1: nonEmpty(addr['line1']),
    line2: line2Raw.length > 0 ? line2Raw : null,
    city: nonEmpty(addr['city']),
    state: nonEmpty(addr['state']),
    postalCode: nonEmpty(addr['postalCode']),
    country: rawCountry.length === 2 ? rawCountry : 'US',
  };
}

/**
 * Order documents (plan/46 INV-T13 – INV-T15): parcel document lists, 5-minute signed downloads
 * for buyer/seller/admin, and on-demand packing slips (not stored, no prices).
 */
@Injectable()
export class OrderDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Loads `documents` (invoice first, then credit notes by `issuedAt`) and `documentStatus`
   * (`none` | `preparing` | `issued`) for all parcels of an order in one batch (no N+1).
   */
  async loadForParcels(
    subOrderIds: readonly string[],
  ): Promise<Map<string, ParcelDocumentsSummary>> {
    const out = new Map<string, ParcelDocumentsSummary>();
    if (subOrderIds.length === 0) return out;

    const [docs, captures, cash, codSales] = await Promise.all([
      this.prisma.document.findMany({
        where: { subOrderId: { in: [...subOrderIds] } },
        select: {
          id: true,
          kind: true,
          number: true,
          subOrderId: true,
          pdfKey: true,
          issuedAt: true,
        },
        orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.paymentCapture.findMany({
        where: { subOrderId: { in: [...subOrderIds] }, status: 'succeeded' },
        select: { subOrderId: true },
      }),
      this.prisma.cashCollection.findMany({
        where: { subOrderId: { in: [...subOrderIds] } },
        select: { subOrderId: true },
      }),
      // Cash on delivery paid by the wallet in full has no cash row.
      this.prisma.ledgerJournal.findMany({
        where: { type: 'cod_sale', refType: 'sub_order', refId: { in: [...subOrderIds] } },
        select: { refId: true },
      }),
    ]);

    const paidSet = new Set([
      ...captures.map((c) => c.subOrderId),
      ...cash.map((c) => c.subOrderId),
      ...codSales.map((j) => j.refId),
    ]);
    const bySubOrder = new Map<string, typeof docs>();
    for (const d of docs) {
      const list = bySubOrder.get(d.subOrderId) ?? [];
      list.push(d);
      bySubOrder.set(d.subOrderId, list);
    }

    for (const subOrderId of subOrderIds) {
      const raw = bySubOrder.get(subOrderId) ?? [];
      const sorted = [...raw].sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'invoice' ? -1 : 1;
        return a.issuedAt.getTime() - b.issuedAt.getTime();
      });
      const documents: DocumentView[] = sorted.map((d) => ({
        id: d.id,
        kind: documentKindSchema.parse(d.kind),
        number: d.number,
        issuedAt: d.issuedAt.toISOString(),
        ready: d.pdfKey !== null,
      }));
      const invoice = sorted.find((d) => d.kind === 'invoice');
      const documentStatus: DocumentParcelStatus =
        invoice && invoice.pdfKey !== null
          ? 'issued'
          : paidSet.has(subOrderId) || invoice
            ? 'preparing'
            : 'none';
      out.set(subOrderId, { documents, documentStatus });
    }
    return out;
  }

  async downloadForBuyer(
    accountId: string,
    orderNumber: string,
    documentId: string,
  ): Promise<DocumentDownload> {
    const order = await this.prisma.order.findFirst({
      where: { orderNumber, accountId },
      select: { subOrders: { select: { id: true } } },
    });
    if (!order) {
      throw new AppError('DOCUMENT_NOT_FOUND', 404, { detail: 'document not found' });
    }
    return this.issueDownloadUrl(
      documentId,
      order.subOrders.map((s) => s.id),
    );
  }

  async downloadForSeller(
    actor: Actor,
    subOrderId: string,
    documentId: string,
  ): Promise<DocumentDownload> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true },
    });
    if (!seller) {
      throw new AppError('DOCUMENT_NOT_FOUND', 404, { detail: 'document not found' });
    }
    assertMemberCan(
      actor,
      seller.id,
      Permission.SELLER_ORDER_FULFIL,
      Permission.SELLER_FINANCE_READ,
    );
    const sub = await this.prisma.subOrder.findFirst({
      where: { id: subOrderId, sellerId: seller.id },
      select: { id: true },
    });
    if (!sub) {
      throw new AppError('DOCUMENT_NOT_FOUND', 404, { detail: 'document not found' });
    }
    return this.issueDownloadUrl(documentId, [sub.id]);
  }

  async downloadForAdmin(orderId: string, documentId: string): Promise<DocumentDownload> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { subOrders: { select: { id: true } } },
    });
    if (!order) {
      throw new AppError('DOCUMENT_NOT_FOUND', 404, { detail: 'document not found' });
    }
    return this.issueDownloadUrl(
      documentId,
      order.subOrders.map((s) => s.id),
    );
  }

  private async issueDownloadUrl(
    documentId: string,
    allowedSubOrderIds: readonly string[],
  ): Promise<DocumentDownload> {
    if (allowedSubOrderIds.length === 0) {
      throw new AppError('DOCUMENT_NOT_FOUND', 404, { detail: 'document not found' });
    }
    const doc = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: { id: true, subOrderId: true, number: true, pdfKey: true },
    });
    if (!doc || !allowedSubOrderIds.includes(doc.subOrderId)) {
      throw new AppError('DOCUMENT_NOT_FOUND', 404, { detail: 'document not found' });
    }
    if (!doc.pdfKey) {
      throw new AppError('DOCUMENT_NOT_READY', 409, {
        detail: 'document is still being prepared',
      });
    }
    const url = await this.storage.createViewUrl(doc.pdfKey, 300, `${doc.number}.pdf`);
    return { url };
  }

  async packingSlipForSeller(
    actor: Actor,
    subOrderId: string,
    boxId?: string,
  ): Promise<{ pdf: Buffer; filename: string }> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true },
    });
    if (!seller) {
      throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' });
    }
    assertMemberCan(actor, seller.id, Permission.SELLER_ORDER_FULFIL);
    const sub = await this.prisma.subOrder.findFirst({
      where: { id: subOrderId, sellerId: seller.id },
      include: {
        order: { select: { orderNumber: true, placedAt: true, shippingAddress: true } },
        ...slipInclude,
      },
    });
    if (!sub) {
      throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' });
    }
    return this.buildPackingSlip(sub, boxId);
  }

  async packingSlipForAdmin(
    orderId: string,
    subOrderId: string,
    boxId?: string,
  ): Promise<{ pdf: Buffer; filename: string }> {
    const sub = await this.prisma.subOrder.findFirst({
      where: { id: subOrderId, orderId },
      include: {
        order: { select: { orderNumber: true, placedAt: true, shippingAddress: true } },
        ...slipInclude,
      },
    });
    if (!sub) {
      throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' });
    }
    return this.buildPackingSlip(sub, boxId);
  }

  /** With a box: only what is in it. Without: everything the seller sends for this order. */
  private async buildPackingSlip(
    sub: {
      id: string;
      status: string;
      sellerNameSnapshot: string;
      order: { orderNumber: string; placedAt: Date; shippingAddress: unknown };
      parcels: (BoxRow & { parcelCode: string | null })[];
      lines: Array<{ titleSnapshot: unknown; qty: number }>;
    },
    boxId?: string,
  ): Promise<{ pdf: Buffer; filename: string }> {
    const only = sub.parcels.length === 1 ? sub.parcels[0] : undefined;
    const box = boxId === undefined ? only : sub.parcels.find((p) => p.id === boxId);
    if (boxId !== undefined && !box) {
      throw new AppError('PARCEL_NOT_FOUND', 404, { detail: 'no such box in this order' });
    }
    if (SLIP_FORBIDDEN_STATUSES.has(sub.status) || box?.status === 'cancelled') {
      throw new AppError('PACKING_SLIP_NOT_AVAILABLE', 409, {
        detail: 'packing slip is only available for confirmed parcels that are not cancelled',
      });
    }
    const parcelCode = box?.parcelCode ?? null;
    const slip: PackingSlip = packingSlipSchema.parse({
      orderNumber: sub.order.orderNumber,
      parcelCode,
      shopName: sub.sellerNameSnapshot,
      placedAt: sub.order.placedAt.toISOString(),
      shipTo: toShipTo(sub.order.shippingAddress),
      lines:
        boxId === undefined || !box
          ? sub.lines.map((l) => ({ title: lineTitle(l.titleSnapshot), qty: l.qty }))
          : boxItems(box).map((i) => ({ title: i.title, qty: i.qty })),
    });
    const pdf = await packingSlipPdf(slip, documentMessages.en, new Date());
    const fileTag = parcelCode ?? sub.order.orderNumber;
    return { pdf, filename: `packing-slip-${fileTag}.pdf` };
  }
}
