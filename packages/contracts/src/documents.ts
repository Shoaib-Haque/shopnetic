import { z } from 'zod';
import { warehouseAddressSchema } from './inventory.js';

/**
 * Invoices, credit notes and packing slips (plan/46). A stored document is rendered only from its
 * snapshot (INV-T3), so the same snapshot always gives the same PDF.
 */

export const documentKindSchema = z.enum(['invoice', 'credit_note']);
export type DocumentKind = z.infer<typeof documentKindSchema>;

const NUMBER_PREFIX: Record<DocumentKind, string> = { invoice: 'SN-INV', credit_note: 'SN-CN' };

/** INV-D3: `SN-INV-2026-000001` / `SN-CN-2026-000001`. */
export function formatDocumentNumber(kind: DocumentKind, year: number, seq: number): string {
  if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new RangeError('bad year');
  if (!Number.isInteger(seq) || seq < 1 || seq > 999_999) throw new RangeError('bad sequence');
  return `${NUMBER_PREFIX[kind]}-${year}-${String(seq).padStart(6, '0')}`;
}

export const DOCUMENT_NUMBER_REGEX = /^SN-(INV|CN)-\d{4}-\d{6}$/;

/** International postal address (the warehouse shape), used for sellers and the platform. */
export const documentPostalAddressSchema = warehouseAddressSchema;
export type DocumentPostalAddress = z.infer<typeof documentPostalAddressSchema>;

/** Where the seller address on a document came from (INV-T4). */
export const documentSellerAddressSourceSchema = z.enum(['business', 'warehouse', 'none']);
export type DocumentSellerAddressSource = z.infer<typeof documentSellerAddressSourceSchema>;

export const documentSellerSchema = z.object({
  legalName: z.string().min(1),
  shopName: z.string().min(1),
  address: documentPostalAddressSchema.nullable(),
  addressSource: documentSellerAddressSourceSchema,
});
export type DocumentSeller = z.infer<typeof documentSellerSchema>;

export const documentBuyerSchema = z.object({
  name: z.string().min(1),
  line1: z.string().min(1),
  line2: z.string().nullable(),
  city: z.string().min(1),
  state: z.string().min(1),
  postalCode: z.string().min(1),
  country: z.string().length(2),
});
export type DocumentBuyer = z.infer<typeof documentBuyerSchema>;

export const documentPlatformSchema = z.object({
  legalName: z.string().min(1),
  address: z.string().min(1),
});
export type DocumentPlatform = z.infer<typeof documentPlatformSchema>;

const minor = z.number().int();

/** One item line. Amounts are positive on an invoice and negative on a credit note. */
export const documentLineSchema = z.object({
  title: z.string().min(1),
  /** The campaign that set the price (plan/49); missing on documents made before it. */
  campaignName: z.string().nullable().optional(),
  qty: z.number().int().min(1),
  unitMinor: minor,
  /** Amount taken off, same sign as the line (INV-T3). */
  discountMinor: minor,
  /** Line total after discount, before tax. */
  netMinor: minor,
  taxCode: z.string().nullable(),
  taxMinor: minor,
});
export type DocumentLine = z.infer<typeof documentLineSchema>;

export const documentPaymentSchema = z.discriminatedUnion('method', [
  z.object({
    method: z.literal('card'),
    brand: z.string().nullable(),
    last4: z
      .string()
      .regex(/^\d{4}$/)
      .nullable(),
  }),
  z.object({ method: z.literal('cod') }),
]);
export type DocumentPayment = z.infer<typeof documentPaymentSchema>;

export const documentTotalsSchema = z.object({
  itemsMinor: minor,
  shippingMinor: minor,
  taxMinor: minor,
  totalMinor: minor,
});
export type DocumentTotals = z.infer<typeof documentTotalsSchema>;

/** Why a credit note was issued (INV-D9: our refunds only). */
export const creditNoteReasonSchema = z.enum([
  'full_refund',
  'refused_at_door',
  'refund',
  'return',
  // plan/50 SH3: one box was cancelled or not delivered.
  'box_not_delivered',
  // plan/51 DG-T46: unused digital items, or the rest of a digital part after them.
  'digital_refund',
]);
export type CreditNoteReason = z.infer<typeof creditNoteReasonSchema>;

/** INV-T3, version 1. */
export const documentSnapshotSchema = z.object({
  v: z.literal(1),
  kind: documentKindSchema,
  number: z.string().regex(DOCUMENT_NUMBER_REGEX),
  issuedAt: z.string().datetime(),
  /** Card captured / cash handed over (invoice) or refund succeeded (credit note). */
  eventAt: z.string().datetime(),
  currency: z.literal('USD'),
  orderNumber: z.string().min(1),
  seller: documentSellerSchema,
  buyer: documentBuyerSchema,
  platform: documentPlatformSchema,
  lines: z.array(documentLineSchema),
  shipping: z.object({ netMinor: minor, taxMinor: minor }),
  totals: documentTotalsSchema,
  payment: documentPaymentSchema,
  /**
   * plan/47 RT4: invoice: paid with the Shopnetic wallet; credit note: refunded to the wallet.
   * Absent on documents issued before the wallet (read as 0).
   */
  walletMinor: z.number().int().nonnegative().optional(),
  /** plan/51 DG3: a digital part, nothing shipped ("Bill to", no shipping total). Absent: shipped. */
  noShipping: z.literal(true).optional(),
  taxExempt: z.boolean(),
  /** Credit notes only. */
  creditNote: z
    .object({
      invoiceNumber: z.string().regex(DOCUMENT_NUMBER_REGEX),
      reason: creditNoteReasonSchema,
    })
    .nullable(),
});
export type DocumentSnapshot = z.infer<typeof documentSnapshotSchema>;

/** A document as listed on an order page (INV-T14). `ready` = the PDF is stored. */
export const documentViewSchema = z.object({
  id: z.string().uuid(),
  kind: documentKindSchema,
  number: z.string(),
  issuedAt: z.string().datetime(),
  ready: z.boolean(),
});
export type DocumentView = z.infer<typeof documentViewSchema>;

/** Invoice status for one parcel (plan/46 INV-T14). */
export const documentParcelStatusSchema = z.enum(['none', 'preparing', 'issued']);
export type DocumentParcelStatus = z.infer<typeof documentParcelStatusSchema>;

/** Signed download link returned by document download endpoints (INV-T13). */
export const documentDownloadSchema = z.object({
  url: z.string().url(),
});
export type DocumentDownload = z.infer<typeof documentDownloadSchema>;

/** Packing slip data (INV-D12): never stored, no prices. */
export const packingSlipSchema = z.object({
  orderNumber: z.string().min(1),
  parcelCode: z.string().min(1).nullable().optional(),
  shopName: z.string().min(1),
  placedAt: z.string().datetime(),
  shipTo: documentBuyerSchema,
  lines: z.array(z.object({ title: z.string().min(1), qty: z.number().int().min(1) })),
});
export type PackingSlip = z.infer<typeof packingSlipSchema>;
