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
