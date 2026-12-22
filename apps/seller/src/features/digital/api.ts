import {
  addLicenseKeysResultSchema,
  digitalFileSchema,
  digitalOfferSchema,
  digitalUploadUrlResponseSchema,
  licenseKeyListSchema,
  type AddLicenseKeysResult,
  type DigitalFile,
  type DigitalOffer,
  type LicenseKeyList,
  type LicenseKeyStatus,
} from '@shopnetic/contracts';
import { z } from 'zod';

/** `OFFLINE` has status 0: no answer at all. `MALFORMED`: an answer we cannot read. */
export class DigitalApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
    this.name = 'DigitalApiError';
  }
}

const errorBodySchema = z.object({ error: z.object({ code: z.string() }) });

async function call(path: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`/api/seller/digital/offers${path}`, init);
  } catch {
    throw new DigitalApiError('OFFLINE', 0);
  }
  if (res.status === 204) return null;
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const parsed = errorBodySchema.safeParse(body);
    throw new DigitalApiError(parsed.success ? parsed.data.error.code : 'INTERNAL', res.status);
  }
  return body;
}

function data<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown): T {
  const envelope = z.object({ data: z.unknown() }).safeParse(body);
  const parsed = schema.safeParse(envelope.success ? envelope.data.data : undefined);
  if (!parsed.success) throw new DigitalApiError('MALFORMED', 200);
  return parsed.data;
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export async function fetchDigitalOffer(offerId: string): Promise<DigitalOffer> {
  return data(digitalOfferSchema, await call(`/${offerId}`));
}

/**
 * Uploads one file: asks for a link, sends the bytes straight to storage with progress, then saves
 * it as waiting for the virus check. `signal` stops the upload; it can be started again.
 */
export async function uploadDigitalFile(
  offerId: string,
  file: File,
  opts: { replacesFileId?: string; onProgress?: (percent: number) => void; signal?: AbortSignal },
): Promise<DigitalFile> {
  const mime = file.type || 'application/octet-stream';
  const link = data(
    digitalUploadUrlResponseSchema,
    await call(
      `/${offerId}/files/upload-url`,
      json({
        name: file.name,
        mime,
        sizeBytes: file.size,
        ...(opts.replacesFileId ? { replacesFileId: opts.replacesFileId } : {}),
      }),
    ),
  );
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', link.uploadUrl);
    xhr.setRequestHeader('content-type', mime);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) opts.onProgress?.(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(
            new DigitalApiError(
              xhr.status === 413 ? 'DIGITAL_FILE_INVALID' : 'UPLOAD_FAILED',
              xhr.status,
            ),
          );
    xhr.onerror = () =>
      reject(new DigitalApiError(navigator.onLine ? 'UPLOAD_FAILED' : 'OFFLINE', 0));
    xhr.onabort = () => reject(new DigitalApiError('ABORTED', 0));
    opts.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file);
  });
  return data(
    digitalFileSchema,
    await call(
      `/${offerId}/files`,
      json({
        fileKey: link.fileKey,
        name: file.name,
        mime,
        ...(opts.replacesFileId ? { replacesFileId: opts.replacesFileId } : {}),
      }),
    ),
  );
}

export async function removeDigitalFile(offerId: string, fileId: string): Promise<void> {
  await call(`/${offerId}/files/${fileId}`, { method: 'DELETE' });
}

export async function fetchLicenseKeys(
  offerId: string,
  opts: { status?: LicenseKeyStatus; cursor?: string } = {},
): Promise<LicenseKeyList> {
  const q = new URLSearchParams();
  if (opts.status) q.set('status', opts.status);
  if (opts.cursor) q.set('cursor', opts.cursor);
  const qs = q.toString();
  return data(licenseKeyListSchema, await call(`/${offerId}/keys${qs ? `?${qs}` : ''}`));
}

export async function addLicenseKeys(offerId: string, text: string): Promise<AddLicenseKeysResult> {
  return data(addLicenseKeysResultSchema, await call(`/${offerId}/keys`, json({ text })));
}

export async function withdrawLicenseKey(offerId: string, keyId: string): Promise<void> {
  await call(`/${offerId}/keys/${keyId}/withdraw`, { method: 'POST' });
}
