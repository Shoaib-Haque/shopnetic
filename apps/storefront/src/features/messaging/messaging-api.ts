import {
  messageListResponseSchema,
  messageViewSchema,
  threadListItemSchema,
  threadListResponseSchema,
  uploadUrlResponseSchema,
  type MessageListResponse,
  type MessageView,
  type ThreadListItem,
  type ThreadListResponse,
  type UploadUrlResponse,
  messageReportResultSchema,
  type MessageReportResult,
  type ReportMessageBody,
} from '@shopnetic/contracts';
import { z } from 'zod';

export class MessagingClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly isOffline: boolean;

  constructor(code: string, status: number, message: string, isOffline = false) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'MessagingClientError';
    this.code = code;
    this.status = status;
    this.isOffline = isOffline;
  }
}

const errorEnvelopeSchema = z.object({
  error: z
    .object({
      code: z.string().optional(),
      message: z.string().optional(),
    })
    .optional(),
});

async function parseEnvelope<S extends z.ZodTypeAny>(
  res: Response,
  schema: S,
): Promise<z.infer<S>> {
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const parsedErr = errorEnvelopeSchema.safeParse(json);
    const code =
      parsedErr.success && parsedErr.data.error?.code ? parsedErr.data.error.code : 'INTERNAL';
    const msg =
      parsedErr.success && parsedErr.data.error?.message
        ? parsedErr.data.error.message
        : `Request failed (${res.status})`;
    throw new MessagingClientError(code, res.status, msg, false);
  }
  const outer = z.object({ data: z.unknown() }).safeParse(json);
  if (!outer.success) {
    throw new MessagingClientError('INTERNAL', 502, 'Unexpected server response', false);
  }
  const parsed = schema.safeParse(outer.data.data);
  if (!parsed.success) {
    throw new MessagingClientError('INTERNAL', 502, 'Unexpected server response', false);
  }
  return parsed.data;
}

async function safeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new MessagingClientError('OFFLINE', 0, 'Offline', true);
  }
  try {
    return await fetch(input, init);
  } catch {
    throw new MessagingClientError('OFFLINE', 0, 'Network error', true);
  }
}

export async function listBuyerThreads(
  params: { cursor?: string; limit?: number } = {},
): Promise<ThreadListResponse> {
  const query = new URLSearchParams();
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.limit) query.set('limit', String(params.limit));
  const qs = query.size > 0 ? `?${query.toString()}` : '';
  const res = await safeFetch(`/api/messaging/threads${qs}`, { cache: 'no-store' });
  return parseEnvelope(res, threadListResponseSchema);
}

export async function startBuyerOrderThread(subOrderId: string): Promise<ThreadListItem> {
  const res = await safeFetch('/api/messaging/threads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subOrderId }),
  });
  return parseEnvelope(res, threadListItemSchema);
}

export async function startBuyerPreSaleThread(
  sellerId: string,
  productId?: string,
): Promise<ThreadListItem> {
  const res = await safeFetch('/api/messaging/threads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sellerId, ...(productId ? { productId } : {}) }),
  });
  return parseEnvelope(res, threadListItemSchema);
}

export async function listBuyerMessages(
  threadId: string,
  cursor?: string,
): Promise<MessageListResponse> {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  const res = await safeFetch(
    `/api/messaging/threads/${encodeURIComponent(threadId)}/messages${qs}`,
    {
      cache: 'no-store',
    },
  );
  return parseEnvelope(res, messageListResponseSchema);
}

export async function sendBuyerMessage(
  threadId: string,
  payload: { body?: string; attachmentKeys?: string[] },
): Promise<MessageView> {
  const res = await safeFetch(`/api/messaging/threads/${encodeURIComponent(threadId)}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseEnvelope(res, messageViewSchema);
}

export async function markBuyerThreadRead(
  threadId: string,
  lastReadMessageId?: string,
): Promise<void> {
  await safeFetch(`/api/messaging/threads/${encodeURIComponent(threadId)}/read`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(lastReadMessageId ? { lastReadMessageId } : {}),
  });
}

export async function toggleBuyerThreadMute(threadId: string): Promise<{ buyerMuted: boolean }> {
  const res = await safeFetch(`/api/messaging/threads/${encodeURIComponent(threadId)}/mute`, {
    method: 'POST',
  });
  return parseEnvelope(res, z.object({ buyerMuted: z.boolean() }));
}

export async function reportBuyerMessage(
  threadId: string,
  payload: ReportMessageBody,
): Promise<MessageReportResult> {
  const res = await safeFetch(`/api/messaging/threads/${encodeURIComponent(threadId)}/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseEnvelope(res, messageReportResultSchema);
}

const privateUploadUrlSchema = uploadUrlResponseSchema.extend({ publicUrl: z.string() });

export async function requestBuyerMessageUploadUrl(
  threadId: string,
  fileName: string,
  contentType: string,
): Promise<UploadUrlResponse> {
  const res = await safeFetch(`/api/messaging/threads/${encodeURIComponent(threadId)}/upload-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName, contentType }),
  });
  return parseEnvelope(res, privateUploadUrlSchema);
}

export async function uploadFileToSignedUrl(uploadUrl: string, file: File): Promise<void> {
  const res = await safeFetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  });
  if (!res.ok) {
    const json: unknown = await res.json().catch(() => null);
    const parsedErr = errorEnvelopeSchema.safeParse(json);
    const code =
      parsedErr.success && parsedErr.data.error?.code ? parsedErr.data.error.code : 'UPLOAD_FAILED';
    throw new MessagingClientError(code, res.status, `Upload failed (${res.status})`, false);
  }
}
