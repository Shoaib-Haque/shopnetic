import { z } from 'zod';
import { ESCROW_RELEASE_DAYS } from './ledger.js';

/** plan/51 digital goods. Shared rules; DG1 to DG4 build on them. */

/** DG-T4 */
export const PRODUCT_KINDS = ['physical', 'digital_file', 'digital_key'] as const;
export const productKindSchema = z.enum(PRODUCT_KINDS);
export type ProductKind = z.infer<typeof productKindSchema>;

/** DG-T5: what a seller part holds. */
export const PART_KINDS = ['physical', 'digital'] as const;
export const partKindSchema = z.enum(PART_KINDS);
export type PartKind = z.infer<typeof partKindSchema>;

export function partKindOf(kind: ProductKind): PartKind {
  return kind === 'physical' ? 'physical' : 'digital';
}

const DAY_MS = 86_400_000;

/** DG-D6: a bought file can be downloaded for a year, 10 times. */
export const DIGITAL_ACCESS_DAYS = 365;
export const DIGITAL_DOWNLOADS_PER_FILE = 10;
/** DG-P2: what the seller or staff add at a time. */
export const DIGITAL_DOWNLOADS_ADDED = 10;
/** DG-T14: a download link lives 5 minutes; asking again within it counts once. */
export const DIGITAL_LINK_SECONDS = 300;
/** DG-D2: refund of an unused item within 14 days of the release. */
export const DIGITAL_REFUND_DAYS = 14;
/** DG-D5: the seller's money is held 14 days after the release. */
export const DIGITAL_ESCROW_DAYS = 14;
/** DG-T20 */
export const DIGITAL_ACCESS_REMINDER_DAYS = 30;
export const DIGITAL_LOW_KEYS = 5;
/** DG-P8: files are deleted 30 days after the last buyer's year ends. */
export const DIGITAL_FILE_KEEP_DAYS = 30;
/** DG-P5 */
export const DIGITAL_MAX_FILES_PER_OFFER = 10;
export const DIGITAL_MAX_FILE_BYTES = 500 * 1024 * 1024;

/** DG-P5: allowed files by extension, with the type the upload must declare. No programs. */
export const DIGITAL_FILE_TYPES = {
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  zip: 'application/zip',
} as const satisfies Record<string, string>;

export type DigitalFileProblem = 'type' | 'size';

/** Why a file cannot be sold, or null. Name and declared type must agree. */
export function digitalFileProblem(file: {
  name: string;
  mime: string;
  sizeBytes: number;
}): DigitalFileProblem | null {
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
  const expected = Object.entries(DIGITAL_FILE_TYPES).find(([e]) => e === ext)?.[1];
  if (expected === undefined || expected !== file.mime.toLowerCase()) return 'type';
  if (file.sizeBytes <= 0 || file.sizeBytes > DIGITAL_MAX_FILE_BYTES) return 'size';
  return null;
}

/**
 * Stripe tax codes for digital goods, found by the DG0 probe (plan/51 section 5, DG-T24).
 * "Permanent rights": the downloaded copy stays on the buyer's device; only downloading again
 * ends after a year.
 */
export const DIGITAL_TAX_CODES = {
  ebook: 'txcd_10302000',
  audio: 'txcd_10401100',
  video: 'txcd_10402100',
  image: 'txcd_10501000',
  software: 'txcd_10202000',
  game: 'txcd_10201000',
} as const;

/** DG-T19: days the seller's money is held, and the dispute window, by kind. */
export function escrowDaysFor(kind: PartKind): number {
  return kind === 'digital' ? DIGITAL_ESCROW_DAYS : ESCROW_RELEASE_DAYS;
}

export function refundEndsAt(releasedAt: Date): Date {
  return new Date(releasedAt.getTime() + DIGITAL_REFUND_DAYS * DAY_MS);
}

export function accessEndsAt(releasedAt: Date): Date {
  return new Date(releasedAt.getTime() + DIGITAL_ACCESS_DAYS * DAY_MS);
}

/** DG-D2, DG-T15: an active item never downloaded or shown, within 14 days of its release. */
export function canRefundUnused(
  access: { status: string; releasedAt: Date; firstUsedAt: Date | null },
  now: Date,
): boolean {
  return (
    access.status === 'active' &&
    access.firstUsedAt === null &&
    now.getTime() < access.releasedAt.getTime() + DIGITAL_REFUND_DAYS * DAY_MS
  );
}

// ── DG1: selling (plan/51 section 5, Group A) ─────────────────────────────────

export const FILE_SCAN_STATUSES = ['waiting', 'clean', 'refused'] as const;
export const fileScanStatusSchema = z.enum(FILE_SCAN_STATUSES);
export type FileScanStatus = z.infer<typeof fileScanStatusSchema>;

export const LICENSE_KEY_STATUSES = ['free', 'held', 'sold', 'withdrawn'] as const;
export const licenseKeyStatusSchema = z.enum(LICENSE_KEY_STATUSES);
export type LicenseKeyStatus = z.infer<typeof licenseKeyStatusSchema>;

/** A key is one line of at most 200 characters; at most 1,000 lines are added at a time. */
export const DIGITAL_KEY_MAX_LENGTH = 200;
export const DIGITAL_KEYS_PER_ADD = 1000;
/** Where a digital file is stored; the API refuses any other key for it. */
export const DIGITAL_STORAGE_PREFIX = 'digital/';

const digitalNameSchema = z.string().trim().min(1).max(200);
const mimeSchema = z.string().trim().min(1).max(100);

/** The live version of one file of an offer. */
export const digitalFileSchema = z.object({
  id: z.string().uuid(),
  rootId: z.string().uuid(),
  version: z.number().int().min(1),
  name: z.string(),
  mime: z.string(),
  sizeBytes: z.number().int().positive(),
  scanStatus: fileScanStatusSchema,
  scannedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type DigitalFile = z.infer<typeof digitalFileSchema>;

function refineDigitalFile(
  v: { name: string; mime: string; sizeBytes?: number },
  ctx: z.RefinementCtx,
): void {
  const problem = digitalFileProblem({ name: v.name, mime: v.mime, sizeBytes: v.sizeBytes ?? 1 });
  if (problem === 'type') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['name'],
      message: 'errors.digital.fileType',
    });
  } else if (problem === 'size') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['sizeBytes'],
      message: 'errors.digital.fileSize',
    });
  }
}

export const digitalUploadUrlRequestSchema = z
  .object({
    name: digitalNameSchema,
    mime: mimeSchema,
    sizeBytes: z.number().int().min(1).max(DIGITAL_MAX_FILE_BYTES),
    /** The file this upload replaces (DG-P7); its buyers get the new version. */
    replacesFileId: z.string().uuid().optional(),
  })
  .superRefine(refineDigitalFile);
export type DigitalUploadUrlRequest = z.infer<typeof digitalUploadUrlRequestSchema>;

export const digitalUploadUrlResponseSchema = z.object({
  uploadUrl: z.string().url(),
  fileKey: z.string(),
});
export type DigitalUploadUrlResponse = z.infer<typeof digitalUploadUrlResponseSchema>;

export const registerDigitalFileRequestSchema = z
  .object({
    fileKey: z.string().trim().min(1).max(500),
    name: digitalNameSchema,
    mime: mimeSchema,
    replacesFileId: z.string().uuid().optional(),
  })
  .superRefine(refineDigitalFile);
export type RegisterDigitalFileRequest = z.infer<typeof registerDigitalFileRequestSchema>;

/** Only the last 4 characters of a key ever leave the API in a list (DG-T13). */
export const licenseKeyRowSchema = z.object({
  id: z.string().uuid(),
  last4: z.string(),
  status: licenseKeyStatusSchema,
  createdAt: z.string().datetime(),
});
export type LicenseKeyRow = z.infer<typeof licenseKeyRowSchema>;

export const licenseKeyCountsSchema = z.object({
  free: z.number().int().nonnegative(),
  held: z.number().int().nonnegative(),
  sold: z.number().int().nonnegative(),
  withdrawn: z.number().int().nonnegative(),
});
export type LicenseKeyCounts = z.infer<typeof licenseKeyCountsSchema>;

export const licenseKeyListSchema = z.object({
  items: z.array(licenseKeyRowSchema),
  counts: licenseKeyCountsSchema,
  nextCursor: z.string().nullable(),
});
export type LicenseKeyList = z.infer<typeof licenseKeyListSchema>;

export const licenseKeyListQuerySchema = z.object({
  status: licenseKeyStatusSchema.optional(),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type LicenseKeyListQuery = z.infer<typeof licenseKeyListQuerySchema>;

/** Pasted text or the text of an imported .txt / .csv file: one key per line. */
export const addLicenseKeysRequestSchema = z.object({
  text: z
    .string()
    .min(1)
    .max(DIGITAL_KEYS_PER_ADD * (DIGITAL_KEY_MAX_LENGTH + 2)),
});
export type AddLicenseKeysRequest = z.infer<typeof addLicenseKeysRequestSchema>;

export const addLicenseKeysResultSchema = z.object({
  added: z.number().int().nonnegative(),
  /** Line numbers (from 1) of keys already on this offer or twice in the text. */
  duplicates: z.array(z.object({ line: z.number().int().min(1), last4: z.string() })),
  /** Line numbers of lines longer than 200 characters. */
  tooLong: z.array(z.number().int().min(1)),
});
export type AddLicenseKeysResult = z.infer<typeof addLicenseKeysResultSchema>;

export type ParsedKeyLines =
  | { ok: true; keys: Array<{ line: number; value: string }>; tooLong: number[] }
  | { ok: false; reason: 'empty' | 'too_many' };

/**
 * Splits pasted text into keys: one per line, trimmed, empty lines and a CSV header named "key"
 * skipped. Used by the seller screen (preview) and the API (the rule).
 */
export function parseLicenseKeyLines(text: string): ParsedKeyLines {
  const keys: Array<{ line: number; value: string }> = [];
  const tooLong: number[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, i) => {
    const value = raw.trim();
    if (value === '' || (i === 0 && value.toLowerCase() === 'key')) return;
    if (value.length > DIGITAL_KEY_MAX_LENGTH) tooLong.push(i + 1);
    else keys.push({ line: i + 1, value });
  });
  if (keys.length + tooLong.length > DIGITAL_KEYS_PER_ADD) return { ok: false, reason: 'too_many' };
  if (keys.length === 0 && tooLong.length === 0) return { ok: false, reason: 'empty' };
  return { ok: true, keys, tooLong };
}

export function keyLast4(value: string): string {
  return value.slice(-4);
}

export const DIGITAL_REVIEW_STATES = ['waiting', 'approved', 'not_approved'] as const;
export const digitalReviewStateSchema = z.enum(DIGITAL_REVIEW_STATES);
export type DigitalReviewState = z.infer<typeof digitalReviewStateSchema>;

export function digitalReviewState(o: {
  approvedAt: Date | string | null;
  reviewNote: string | null;
}): DigitalReviewState {
  if (o.approvedAt !== null) return 'approved';
  return o.reviewNote === null ? 'waiting' : 'not_approved';
}

/** A file offer sells with at least one clean file and none waiting or refused; a key offer with a free key. */
export function digitalOfferSellable(
  kind: ProductKind,
  c: { cleanFiles: number; otherFiles: number; freeKeys: number },
): boolean {
  if (kind === 'digital_file') return c.cleanFiles > 0 && c.otherFiles === 0;
  if (kind === 'digital_key') return c.freeKeys > 0;
  return false;
}

export type DigitalOfferStatus =
  | 'under_review'
  | 'active'
  | 'out_of_stock'
  | 'paused'
  | 'suppressed';

/** DG-T28: the offer status follows the review and what can be sold; a pause or suppression stays. */
export function digitalOfferStatus(o: {
  current: string;
  approved: boolean;
  sellable: boolean;
}): DigitalOfferStatus {
  if (o.current === 'paused' || o.current === 'suppressed') return o.current;
  if (!o.approved) return 'under_review';
  return o.sellable ? 'active' : 'out_of_stock';
}

export const digitalOfferSchema = z.object({
  offerId: z.string().uuid(),
  productId: z.string().uuid(),
  productTitle: z.record(z.string()),
  productKind: productKindSchema,
  sellerId: z.string().uuid(),
  shopName: z.string(),
  skuCode: z.string(),
  status: z.string(),
  review: digitalReviewStateSchema,
  reviewNote: z.string().nullable(),
  approvedAt: z.string().datetime().nullable(),
  sellable: z.boolean(),
  files: z.array(digitalFileSchema),
  keys: licenseKeyCountsSchema,
  updatedAt: z.string().datetime(),
});
export type DigitalOffer = z.infer<typeof digitalOfferSchema>;

export const adminDigitalOfferListQuerySchema = z.object({
  review: z.enum([...DIGITAL_REVIEW_STATES, 'all']).default('waiting'),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminDigitalOfferListQuery = z.infer<typeof adminDigitalOfferListQuerySchema>;

export const digitalReviewRequestSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve'), expectedUpdatedAt: z.string().datetime() }),
  z.object({
    decision: z.literal('reject'),
    note: z.string().trim().min(5).max(500),
    expectedUpdatedAt: z.string().datetime(),
  }),
]);
export type DigitalReviewRequest = z.infer<typeof digitalReviewRequestSchema>;

export const setSellerDigitalRequestSchema = z.object({ allowed: z.boolean() });
export type SetSellerDigitalRequest = z.infer<typeof setSellerDigitalRequestSchema>;

export const digitalFileLinkSchema = z.object({
  url: z.string().url(),
  expiresAt: z.string().datetime(),
});
export type DigitalFileLink = z.infer<typeof digitalFileLinkSchema>;

/** Payload of `digital.file_refused` (seller outbox): ids and the file name only. */
export const digitalFileRefusedPayloadSchema = z.object({
  accountId: z.string().uuid(),
  sellerId: z.string().uuid(),
  offerId: z.string().uuid(),
  fileId: z.string().uuid(),
  fileName: z.string(),
});
export type DigitalFileRefusedPayload = z.infer<typeof digitalFileRefusedPayloadSchema>;

/** DG-T20: one notice per buyer and order part; ids and dates only, never a link or a key. */
export const digitalAccessEndingPayloadSchema = z.object({
  buyerAccountId: z.string().uuid(),
  orderId: z.string().uuid(),
  subOrderId: z.string().uuid(),
  orderNumber: z.string(),
  sellerName: z.string(),
  titles: z.array(z.string()).min(1),
  endsAt: z.string().datetime(),
});
export type DigitalAccessEndingPayload = z.infer<typeof digitalAccessEndingPayloadSchema>;

/** DG-T20: an offer reached `DIGITAL_LOW_KEYS` free keys or fewer (once until keys are added). */
export const digitalLowKeysPayloadSchema = z.object({
  accountId: z.string().uuid(),
  sellerId: z.string().uuid(),
  offerId: z.string().uuid(),
  title: z.string(),
  keysLeft: z.number().int().nonnegative(),
});
export type DigitalLowKeysPayload = z.infer<typeof digitalLowKeysPayloadSchema>;

// ── Buyer: what was bought (plan/51 DG3) ────────────────────────────────────

export const ACCESS_STATUSES = ['active', 'ended', 'refunded', 'blocked'] as const;
export const accessStatusSchema = z.enum(ACCESS_STATUSES);
export type AccessStatus = z.infer<typeof accessStatusSchema>;

/** One file of a bought file item: the newest checked version of a file the seller keeps. */
export const myDigitalFileSchema = z.object({
  rootId: z.string().uuid(),
  name: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  mime: z.string(),
  /** DG-D6, DG-P2: downloads left of this file on this purchase. */
  downloadsLeft: z.number().int().nonnegative(),
});
export type MyDigitalFile = z.infer<typeof myDigitalFileSchema>;

/**
 * One bought unit (a file item or a key). `status` is `ended` once a file's year is over even
 * before the job marks it. A key's value is never in a list (DG-T13); `keyShown` says whether the
 * buyer has seen it (no refund after that, DG-D2).
 */
export const myDigitalItemSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['file', 'key']),
  status: accessStatusSchema,
  orderNumber: z.string(),
  orderLineId: z.string().uuid(),
  unitNo: z.number().int().positive(),
  title: z.string(),
  mediaKey: z.string().nullable(),
  sellerName: z.string(),
  releasedAt: z.string().datetime(),
  /** Files: a year after the release; keys: null (they never end, DG-P1). */
  endsAt: z.string().datetime().nullable(),
  firstUsedAt: z.string().datetime().nullable(),
  files: z.array(myDigitalFileSchema),
  keyShown: z.boolean(),
  /** DG-T15: unused, active, within 14 days of the release, and no case open on the part. */
  canRefund: z.boolean().default(false),
  /** The last moment of "Refund" (14 days after the release). */
  refundEndsAt: z.string().datetime(),
});
export type MyDigitalItem = z.infer<typeof myDigitalItemSchema>;

export const myDigitalListQuerySchema = z.object({
  /** Only the items of this order (the order page). */
  orderNumber: z.string().min(1).max(40).optional(),
});
export type MyDigitalListQuery = z.infer<typeof myDigitalListQuerySchema>;

/** DG-T14: a link for this buyer, valid 5 minutes; asking again in that time does not count. */
export const myDownloadLinkSchema = z.object({
  url: z.string().url(),
  expiresAt: z.string().datetime(),
  downloadsLeft: z.number().int().nonnegative(),
});
export type MyDownloadLink = z.infer<typeof myDownloadLinkSchema>;

/** DG-T15: "Refund" of unused items of one order part (all of them at once is fine). */
export const myDigitalRefundRequestSchema = z.object({
  accessIds: z.array(z.string().uuid()).min(1).max(50),
});
export type MyDigitalRefundRequest = z.infer<typeof myDigitalRefundRequestSchema>;

export const myDigitalRefundSchema = z.object({
  refundId: z.string().uuid(),
  /** `pending`: the bank has not confirmed it yet; the items are refunded already. */
  status: z.enum(['succeeded', 'pending', 'failed']),
  items: z.array(myDigitalItemSchema),
});
export type MyDigitalRefund = z.infer<typeof myDigitalRefundSchema>;

/** DG-T13: the key itself, only in this answer, never cached. */
export const myLicenseKeySchema = z.object({ value: z.string() });
export type MyLicenseKey = z.infer<typeof myLicenseKeySchema>;

// ── Staff: digital sales (plan/51 DG5) ──────────────────────────────────────

export const ACCESS_EVENT_KINDS = [
  'released',
  'download',
  'key_view',
  'downloads_added',
  'blocked',
  'unblocked',
  'ended',
  'refunded',
] as const;
export const accessEventKindSchema = z.enum(ACCESS_EVENT_KINDS);
export type AccessEventKind = z.infer<typeof accessEventKindSchema>;

/** DG-T54: one sold unit as staff see it. The key is never here, only its last 4 characters. */
export const adminDigitalSaleSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['file', 'key']),
  status: accessStatusSchema,
  /** Why it is blocked (staff note, or "Chargeback <ref>"). */
  statusNote: z.string().nullable(),
  /** Blocked by an open chargeback: staff cannot open it again until the bank decides. */
  chargebackOpen: z.boolean(),
  orderId: z.string().uuid(),
  orderNumber: z.string(),
  subOrderId: z.string().uuid(),
  unitNo: z.number().int().positive(),
  title: z.string(),
  sellerName: z.string(),
  buyerEmail: z.string(),
  releasedAt: z.string().datetime(),
  endsAt: z.string().datetime().nullable(),
  firstUsedAt: z.string().datetime().nullable(),
  refunded: z.boolean(),
  keyLast4: z.string().nullable(),
  files: z.array(
    z.object({ rootId: z.string().uuid(), name: z.string(), downloadsLeft: z.number().int() }),
  ),
  updatedAt: z.string().datetime(),
});
export type AdminDigitalSale = z.infer<typeof adminDigitalSaleSchema>;

export const adminDigitalEventSchema = z.object({
  id: z.string().uuid(),
  kind: accessEventKindSchema,
  at: z.string().datetime(),
  actorType: z.enum(['buyer', 'seller', 'staff', 'system']),
  actorEmail: z.string().nullable(),
  fileName: z.string().nullable(),
  note: z.string().nullable(),
});
export type AdminDigitalEvent = z.infer<typeof adminDigitalEventSchema>;

export const adminDigitalSaleDetailSchema = adminDigitalSaleSchema.extend({
  events: z.array(adminDigitalEventSchema),
});
export type AdminDigitalSaleDetail = z.infer<typeof adminDigitalSaleDetailSchema>;

export const adminDigitalSaleListQuerySchema = z.object({
  /** Order number or buyer email, part of it is enough. */
  q: z.string().trim().max(200).optional(),
  status: z.enum([...ACCESS_STATUSES, 'all']).default('all'),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type AdminDigitalSaleListQuery = z.infer<typeof adminDigitalSaleListQuerySchema>;

/** A staff note: 5 to 500 characters, in the access log and the audit log; buyers never see it. */
export const DIGITAL_STAFF_NOTE_MIN = 5;
export const DIGITAL_STAFF_NOTE_MAX = 500;
const staffNote = z.string().trim().min(DIGITAL_STAFF_NOTE_MIN).max(DIGITAL_STAFF_NOTE_MAX);

/** DG-T55: `DIGITAL_DOWNLOADS_ADDED` more downloads for one file, or every file of the item. */
export const adminAddDownloadsRequestSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
  fileRootId: z.string().uuid().nullable().default(null),
  note: staffNote,
});
export type AdminAddDownloadsRequest = z.infer<typeof adminAddDownloadsRequestSchema>;

/** DG-T56: block or open again, always with a note. */
export const adminAccessBlockRequestSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
  note: staffNote,
});
export type AdminAccessBlockRequest = z.infer<typeof adminAccessBlockRequestSchema>;
