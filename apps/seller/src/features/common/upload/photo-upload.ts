import { z } from 'zod';
import { uploadUrlResponseSchema, type UploadUrlResponse } from '@shopnetic/contracts';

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

/** Asks `urlPath` where to put the file, then puts it there. */
export async function uploadPhoto(
  urlPath: string,
  request: { contentType: string; [key: string]: unknown },
  file: File,
): Promise<UploadUrlResponse> {
  const res = await send(urlPath, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fileName: file.name, ...request }),
  });
  const parsed = z
    .object({ data: uploadUrlResponseSchema })
    .safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new PhotoUploadError('server');
  await send(parsed.data.data.uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': request.contentType },
    body: file,
  });
  return parsed.data.data;
}
