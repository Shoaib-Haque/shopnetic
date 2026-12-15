import {
  blockedBuyerListSchema,
  messageListResponseSchema,
  messageViewSchema,
  savedReplyDtoSchema,
  threadListItemSchema,
  threadListResponseSchema,
  uploadUrlResponseSchema,
  type BlockedBuyerList,
  type MessageListResponse,
  type MessageView,
  type SavedReplyDto,
  type SellerThreadTab,
  type ThreadListItem,
  type ThreadListResponse,
  type UploadUrlResponse,
  messageReportResultSchema,
  type MessageReportResult,
  type ReportMessageBody,
} from '@shopnetic/contracts';
import { z } from 'zod';

export class SellerMessagingClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly isOffline: boolean;

  constructor(code: string, status: number, message: string, isOffline = false) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'SellerMessagingClientError';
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
    throw new SellerMessagingClientError(code, res.status, msg, false);
  }
  const outer = z.object({ data: z.unknown() }).safeParse(json);
  if (!outer.success) {
    throw new SellerMessagingClientError('INTERNAL', 502, 'Unexpected server response', false);
  }
  const parsed = schema.safeParse(outer.data.data);
  if (!parsed.success) {
    throw new SellerMessagingClientError('INTERNAL', 502, 'Unexpected server response', false);
  }
  return parsed.data;
}

async function safeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new SellerMessagingClientError('OFFLINE', 0, 'Offline', true);
  }
  try {
    return await fetch(input, init);
  } catch {
    throw new SellerMessagingClientError('OFFLINE', 0, 'Network error', true);
  }
}

export async function listSellerThreads(params?: {
  tab?: SellerThreadTab;
  q?: string;
  cursor?: string;
  limit?: number;
}): Promise<ThreadListResponse> {
  const qs = new URLSearchParams();
  if (params?.tab) qs.set('tab', params.tab);
  if (params?.q) qs.set('q', params.q);
  if (params?.cursor) qs.set('cursor', params.cursor);
  if (params?.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  const res = await safeFetch(`/api/seller/messaging/threads${query ? `?${query}` : ''}`, {
    cache: 'no-store',
  });
  return parseEnvelope(res, threadListResponseSchema);
}

export async function startSellerOrderThread(subOrderId: string): Promise<ThreadListItem> {
  const res = await safeFetch('/api/seller/messaging/threads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subOrderId }),
  });
  return parseEnvelope(res, threadListItemSchema);
}

export async function listSellerMessages(
  threadId: string,
  cursor?: string,
): Promise<MessageListResponse> {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  const res = await safeFetch(
    `/api/seller/messaging/threads/${encodeURIComponent(threadId)}/messages${qs}`,
    { cache: 'no-store' },
  );
  return parseEnvelope(res, messageListResponseSchema);
}

export async function sendSellerMessage(
  threadId: string,
  payload: { body?: string; attachmentKeys?: string[] },
): Promise<MessageView> {
  const res = await safeFetch(
    `/api/seller/messaging/threads/${encodeURIComponent(threadId)}/messages`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  return parseEnvelope(res, messageViewSchema);
}

export async function markSellerThreadRead(
  threadId: string,
  lastReadMessageId?: string,
): Promise<void> {
  await safeFetch(`/api/seller/messaging/threads/${encodeURIComponent(threadId)}/read`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(lastReadMessageId ? { lastReadMessageId } : {}),
  });
}

const privateUploadUrlSchema = uploadUrlResponseSchema.extend({ publicUrl: z.string() });

export async function requestSellerMessageUploadUrl(
  threadId: string,
  fileName: string,
  contentType: string,
): Promise<UploadUrlResponse> {
  const res = await safeFetch(
    `/api/seller/messaging/threads/${encodeURIComponent(threadId)}/upload-url`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName, contentType }),
    },
  );
  return parseEnvelope(res, privateUploadUrlSchema);
}

export async function uploadSellerFileToSignedUrl(uploadUrl: string, file: File): Promise<void> {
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
    throw new SellerMessagingClientError(code, res.status, `Upload failed (${res.status})`, false);
  }
}

export async function listSavedReplies(): Promise<SavedReplyDto[]> {
  const res = await safeFetch('/api/seller/messaging/saved-replies', { cache: 'no-store' });
  return parseEnvelope(res, z.array(savedReplyDtoSchema));
}

export async function createSavedReply(text: string): Promise<SavedReplyDto> {
  const res = await safeFetch('/api/seller/messaging/saved-replies', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  return parseEnvelope(res, savedReplyDtoSchema);
}

export async function deleteSavedReply(id: string): Promise<void> {
  const res = await safeFetch(`/api/seller/messaging/saved-replies/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  await parseEnvelope(res, z.object({ deleted: z.boolean() }));
}

export async function reorderSavedReplies(orderedIds: string[]): Promise<SavedReplyDto[]> {
  const res = await safeFetch('/api/seller/messaging/saved-replies/reorder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderedIds }),
  });
  return parseEnvelope(res, z.array(savedReplyDtoSchema));
}

export async function listBlockedBuyers(): Promise<BlockedBuyerList> {
  const res = await safeFetch('/api/seller/messaging/blocks', { cache: 'no-store' });
  return parseEnvelope(res, blockedBuyerListSchema);
}

export async function blockBuyer(buyerAccountId: string): Promise<{ blocked: boolean }> {
  const res = await safeFetch('/api/seller/messaging/blocks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ buyerAccountId }),
  });
  return parseEnvelope(res, z.object({ blocked: z.boolean() }));
}

export async function unblockBuyer(buyerAccountId: string): Promise<{ blocked: boolean }> {
  const res = await safeFetch(
    `/api/seller/messaging/blocks/${encodeURIComponent(buyerAccountId)}`,
    { method: 'DELETE' },
  );
  return parseEnvelope(res, z.object({ blocked: z.boolean() }));
}

export async function reportSellerMessage(
  threadId: string,
  payload: ReportMessageBody,
): Promise<MessageReportResult> {
  const res = await safeFetch(
    `/api/seller/messaging/threads/${encodeURIComponent(threadId)}/report`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  return parseEnvelope(res, messageReportResultSchema);
}
