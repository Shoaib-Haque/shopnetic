import { extname } from 'node:path';
import sharp from 'sharp';
import { detectMediaFileType } from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';
import { AppError } from '../common/app-error.js';
import type { ApiEnv } from '../config/env.js';
import { checkImageContentModeration } from './rekognition-moderation.js';

const log = createLogger({ service: 'message-attachment' });

export const MESSAGE_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB (plan/48 MS-D5, MS-T8)

export const MESSAGE_ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export const MESSAGE_ALLOWED_MIME_TYPES = new Set([
  ...MESSAGE_ALLOWED_IMAGE_MIME_TYPES,
  'application/pdf',
]);

const MIME_EXTENSIONS: Record<string, readonly string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'image/gif': ['.gif'],
  'application/pdf': ['.pdf'],
};

export function isAllowedMessageExtensionForMime(fileName: string, contentType: string): boolean {
  const allowed = MIME_EXTENSIONS[contentType];
  if (!allowed) return false;
  return allowed.includes(extname(fileName).toLowerCase());
}

export function isPdfMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 // F
  );
}

/** Size and real type of an attachment, read from its bytes. Refuses anything not allowed. */
function assertMessageAttachment(fileBuffer: Buffer, key: string): string {
  if (fileBuffer.length > MESSAGE_ATTACHMENT_MAX_BYTES) {
    throw new AppError('MEDIA_FILE_TOO_LARGE', 413, {
      detail: `Message attachment exceeds the 10MB limit (${MESSAGE_ATTACHMENT_MAX_BYTES} bytes)`,
    });
  }
  if (extname(key).toLowerCase() === '.pdf') {
    if (!isPdfMagicBytes(fileBuffer)) {
      throw new AppError('MEDIA_TYPE_INVALID', 415, {
        detail: 'Message PDF attachment failed magic-byte verification',
      });
    }
    return 'application/pdf';
  }
  const detected = detectMediaFileType(fileBuffer);
  if (
    !detected ||
    detected.kind !== 'image' ||
    !MESSAGE_ALLOWED_IMAGE_MIME_TYPES.has(detected.mimeType)
  ) {
    throw new AppError('MEDIA_TYPE_INVALID', 415, {
      detail: 'Message attachment must be a valid JPG, PNG, WebP, GIF, or PDF file',
    });
  }
  return detected.mimeType;
}

export interface MessageAttachmentFile {
  buffer: Buffer;
  mime: string;
  width?: number;
  height?: number;
}

/** Checks a stored attachment without changing it, and reads the picture size. */
export async function inspectMessageAttachment(
  fileBuffer: Buffer,
  key: string,
): Promise<MessageAttachmentFile> {
  const mime = assertMessageAttachment(fileBuffer, key);
  if (mime === 'application/pdf') return { buffer: fileBuffer, mime };
  try {
    const { width, height } = await sharp(fileBuffer).metadata();
    return {
      buffer: fileBuffer,
      mime,
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
    };
  } catch {
    throw new AppError('MEDIA_TYPE_INVALID', 415, { detail: 'Corrupt or unreadable image file' });
  }
}

/**
 * Validates and normalizes an uploaded message attachment (plan/48 MS-T8):
 * - Enforces 10 MB limit
 * - Checks magic bytes for PDF (%PDF) or allowed images (JPG, PNG, WebP, GIF)
 * - Re-encodes images with sharp to strip EXIF and verify integrity
 * - Runs image content moderation
 */
export async function validateAndProcessMessageAttachment(
  fileBuffer: Buffer,
  key: string,
  env?: ApiEnv,
): Promise<MessageAttachmentFile> {
  const mime = assertMessageAttachment(fileBuffer, key);
  if (mime === 'application/pdf') return { buffer: fileBuffer, mime };

  let processedBuffer: Buffer;
  let width: number | undefined;
  let height: number | undefined;
  try {
    const pipeline = sharp(fileBuffer, { animated: mime === 'image/gif' }).rotate();
    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
    processedBuffer = data;
    width = info.width;
    height = info.height;
  } catch {
    throw new AppError('MEDIA_TYPE_INVALID', 415, {
      detail: 'Corrupt or unreadable image file',
    });
  }

  let moderation = {
    prohibited: false,
    labels: [] as { name: string; confidence: number }[],
  };
  try {
    moderation = await checkImageContentModeration(processedBuffer, {
      enabled: env?.REKOGNITION_ENABLED,
      region: env?.REKOGNITION_REGION,
      minConfidence: env?.REKOGNITION_MIN_CONFIDENCE,
      accessKeyId: env?.REKOGNITION_ACCESS_KEY_ID || env?.STORAGE_ACCESS_KEY_ID,
      secretAccessKey: env?.REKOGNITION_SECRET_ACCESS_KEY || env?.STORAGE_SECRET_ACCESS_KEY,
      filenameHint: key,
    });
  } catch (err) {
    log.warn(
      { key, err: err instanceof Error ? err.message : String(err) },
      'Failed to check image moderation via Rekognition; failing open',
    );
  }

  if (moderation.prohibited) {
    throw new AppError('MEDIA_CONTENT_PROHIBITED', 422, {
      detail: `Media content prohibited: ${
        moderation.labels.map((l) => `${l.name} (${Math.round(l.confidence)}%)`).join(', ') ||
        'inappropriate material detected'
      }`,
    });
  }

  return {
    buffer: processedBuffer,
    mime,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
  };
}
