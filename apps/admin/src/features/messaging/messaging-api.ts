import type { z } from 'zod';
import {
  activeRestrictionSchema,
  adminAttachmentViewSchema,
  adminThreadDetailSchema,
  adminThreadLockStateSchema,
  adminThreadSearchResponseSchema,
  messageViewSchema,
  type RestrictionDuration,
} from '@shopnetic/contracts';
import { AdminApiError, adminApi } from '@/features/admin-api/client';

export type MessagingErrorKey =
  | 'offline'
  | 'forbidden'
  | 'notFound'
  | 'conflict'
  | 'validation'
  | 'failed';

/** Maps any failure to a text key; server texts are never shown. */
export function messagingErrorKey(err: unknown): MessagingErrorKey {
  const offline = typeof navigator !== 'undefined' && !navigator.onLine;
  if (offline) return 'offline';
  if (!(err instanceof AdminApiError)) return 'failed';
  if (err.code === 'OFFLINE') return 'offline';
  switch (err.status) {
    case 403:
      return 'forbidden';
    case 404:
      return 'notFound';
    case 409:
      return 'conflict';
    case 422:
      return 'validation';
    default:
      return 'failed';
  }
}

async function call<S extends z.ZodTypeAny>(
  schema: S,
  path: string,
  body?: Record<string, unknown>,
): Promise<z.infer<S>> {
  const raw = await adminApi<unknown>(
    `/messaging${path}`,
    body === undefined ? {} : { method: 'POST', body },
  );
  return schema.parse(raw);
}

const threadPath = (id: string) => `/threads/${encodeURIComponent(id)}`;
const optional = (key: string, value: string | null | undefined) => (value ? { [key]: value } : {});

export function searchThreads(q: string, cursor?: string) {
  const params = new URLSearchParams({ q, ...optional('cursor', cursor) });
  return call(adminThreadSearchResponseSchema, `/threads?${params.toString()}`);
}

/** Writes one audit row per call, so call it only when a person opens something. */
export function viewThread(id: string, reason: string | null, cursor?: string) {
  return call(adminThreadDetailSchema, `${threadPath(id)}/view`, {
    ...optional('reason', reason),
    ...optional('cursor', cursor),
  });
}

export function viewAttachment(threadId: string, attachmentId: string, reason: string | null) {
  return call(
    adminAttachmentViewSchema,
    `${threadPath(threadId)}/attachments/${encodeURIComponent(attachmentId)}/view`,
    optional('reason', reason),
  );
}

export function setThreadLock(id: string, lock: boolean, reason: string) {
  return call(adminThreadLockStateSchema, `${threadPath(id)}/${lock ? 'lock' : 'unlock'}`, {
    reason,
  });
}

export function warnParticipant(id: string, targetSide: 'buyer' | 'seller', reason: string) {
  return call(messageViewSchema, `${threadPath(id)}/warn`, { targetSide, reason });
}

export function getRestriction(accountId: string) {
  return call(activeRestrictionSchema, `/restrictions/${encodeURIComponent(accountId)}`);
}

export function restrictAccount(accountId: string, duration: RestrictionDuration, reason: string) {
  return call(activeRestrictionSchema, '/restrictions', { accountId, duration, reason });
}

export function liftRestriction(accountId: string, reason: string) {
  return call(activeRestrictionSchema, `/restrictions/${encodeURIComponent(accountId)}/lift`, {
    reason,
  });
}
