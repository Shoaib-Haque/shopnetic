import { z } from 'zod';
import {
  SELLER_PHOTO_MIME_TYPES,
  uploadUrlResponseSchema,
  type SellerPhotoUploadUrlRequest,
} from '@shopnetic/contracts';

/** Why a photo did not go up; each has its own message. */
export type PhotoError = 'type' | 'size' | 'blocked' | 'offline' | 'server';

export class PhotoUploadError extends Error {
  constructor(readonly reason: PhotoError) {
    super(reason);
    this.name = 'PhotoUploadError';
  }
}

const REASONS: Partial<Record<string, PhotoError>> = {
  MEDIA_TYPE_INVALID: 'type',
  MEDIA_FILE_EMPTY: 'type',
  MEDIA_FILE_TOO_LARGE: 'size',
  MEDIA_CONTENT_PROHIBITED: 'blocked',
};
const errorBodySchema = z.object({ error: z.object({ code: z.string() }) });

export function photoMimeType(file: File): SellerPhotoUploadUrlRequest['contentType'] | null {
  return SELLER_PHOTO_MIME_TYPES.find((type) => type === file.type) ?? null;
}

async function send(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new PhotoUploadError('offline');
  }
  if (res.ok) return res;
  const body = errorBodySchema.safeParse(await res.json().catch(() => null));
  throw new PhotoUploadError((body.success && REASONS[body.data.error.code]) || 'server');
}

/** Uploads one photo and returns its file key for the proposal (plan/54 SR-T18). */
export async function uploadProposalPhoto(file: File): Promise<string> {
  const contentType = photoMimeType(file);
  if (!contentType) throw new PhotoUploadError('type');
  const res = await send('/api/seller/products/photo-upload-url', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fileName: file.name, contentType }),
  });
  const parsed = z
    .object({ data: uploadUrlResponseSchema })
    .safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new PhotoUploadError('server');
  await send(parsed.data.data.uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': contentType },
    body: file,
  });
  return parsed.data.data.fileKey;
}

/** Tidies up a photo that was taken out again. The seller does not wait for it. */
export function discardProposalPhoto(fileKey: string): void {
  void fetch('/api/seller/products/photo-upload-discard', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fileKey }),
  }).catch(() => undefined);
}
