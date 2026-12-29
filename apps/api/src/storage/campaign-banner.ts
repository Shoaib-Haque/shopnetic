import { extname } from 'node:path';
import sharp from 'sharp';
import {
  CAMPAIGN_BANNER_MAX_BYTES,
  SLOT_IMAGE_DIMENSIONS,
  detectMediaFileType,
  isInternalStorageKey,
  type SlotImageKind,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import type { StorageService } from './storage.service.js';

const EXPECTED_EXTS: Record<string, readonly string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
};

/**
 * Validates a campaign banner image buffer (CM-T28):
 * - <= 5 MB
 * - Magic bytes must be JPEG, PNG, or WebP and match the key's file extension
 * - Re-orients and strips EXIF via sharp
 * - Checks minimum pixel dimensions when `slot` is known (`SLOT_IMAGE_DIMENSIONS`)
 */
export function validateCampaignBannerBuffer(
  fileBuffer: Buffer,
  key: string,
  slot: SlotImageKind | null,
): Promise<{ buffer: Buffer; width: number; height: number }> {
  return validateBannerImage(fileBuffer, key, slot ? SLOT_IMAGE_DIMENSIONS[slot] : null);
}

/** The same checks for any picture with a smallest size, e.g. the logo and banner of a shop. */
export async function validateBannerImage(
  fileBuffer: Buffer,
  key: string,
  min: { minWidth: number; minHeight: number } | null,
): Promise<{ buffer: Buffer; width: number; height: number }> {
  if (fileBuffer.length > CAMPAIGN_BANNER_MAX_BYTES) {
    throw new AppError('MEDIA_FILE_TOO_LARGE', 413, {
      detail: `Banner image exceeds the 5MB limit (${CAMPAIGN_BANNER_MAX_BYTES} bytes)`,
    });
  }

  const detected = detectMediaFileType(fileBuffer);
  if (!detected || !(detected.mimeType in EXPECTED_EXTS)) {
    throw new AppError('MEDIA_TYPE_INVALID', 415, {
      detail: 'Banner must be a valid JPG, PNG, or WebP image',
    });
  }

  const ext = extname(key).toLowerCase();
  const allowedExts = EXPECTED_EXTS[detected.mimeType] ?? [];
  if (!allowedExts.includes(ext)) {
    throw new AppError('MEDIA_TYPE_INVALID', 415, {
      detail: 'File content does not match its extension',
    });
  }

  let rotated: Buffer;
  let width = 0;
  let height = 0;
  try {
    rotated = await sharp(fileBuffer).rotate().toBuffer();
    const meta = await sharp(rotated).metadata();
    width = meta.width ?? 0;
    height = meta.height ?? 0;
  } catch {
    throw new AppError('MEDIA_TYPE_INVALID', 415, {
      detail: 'Corrupt or unreadable banner image file',
    });
  }

  if (width <= 0 || height <= 0) {
    throw new AppError('MEDIA_TYPE_INVALID', 415, {
      detail: 'Unable to determine banner image dimensions',
    });
  }

  if (min && (width < min.minWidth || height < min.minHeight)) {
    throw new AppError('MEDIA_DIMENSIONS_TOO_SMALL', 422, {
      detail: `Banner image (${width}x${height}) is smaller than the required ${min.minWidth}x${min.minHeight}px`,
    });
  }

  return { buffer: rotated, width, height };
}

/**
 * Shared server-side banner verification for both campaigns (`campaign/`) and slots (`slot/`).
 * Verifies prefix, internal key safety, file presence in storage, magic bytes, and pixel dimensions.
 * Returns the checked file, or `null` when there is no storage to read from.
 */
export async function assertStoredBannerImage(
  storage: StorageService | undefined,
  opts: {
    prefix: 'campaign/' | 'slot/';
    key: string;
    slot: SlotImageKind;
    makeError: (rule: string, detail: string) => Error;
  },
): Promise<Buffer | null> {
  if (!opts.key.startsWith(opts.prefix) || !isInternalStorageKey(opts.key)) {
    throw opts.makeError('invalid_banner_key', `Banner key must be under ${opts.prefix}`);
  }
  if (!storage) return null;
  let buf: Buffer;
  try {
    buf = await storage.readFileBuffer(opts.key);
  } catch {
    throw opts.makeError('banner_not_found', 'Uploaded banner file was not found');
  }
  try {
    return (await validateCampaignBannerBuffer(buf, opts.key, opts.slot)).buffer;
  } catch (err) {
    if (err instanceof AppError) {
      const rule =
        err.code === 'MEDIA_FILE_TOO_LARGE'
          ? 'banner_too_large'
          : err.code === 'MEDIA_DIMENSIONS_TOO_SMALL'
            ? 'banner_too_small'
            : 'banner_invalid_type';
      throw opts.makeError(rule, err.detail ?? 'Invalid banner image');
    }
    throw err;
  }
}

/** Has see-through parts: a product cut out of its background, not a full photo (plan/54 SR-T10). */
export async function isSeeThrough(image: Buffer): Promise<boolean> {
  return !(await sharp(image).stats()).isOpaque;
}
