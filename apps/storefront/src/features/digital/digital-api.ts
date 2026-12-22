import { z } from 'zod';
import {
  myDigitalItemSchema,
  myDigitalRefundSchema,
  myDownloadLinkSchema,
  myLicenseKeySchema,
  type MyDigitalItem,
  type MyDigitalRefund,
  type MyDownloadLink,
} from '@shopnetic/contracts';

const listEnvelope = z.object({ data: z.array(myDigitalItemSchema) });
const linkEnvelope = z.object({ data: myDownloadLinkSchema });
const keyEnvelope = z.object({ data: myLicenseKeySchema });
const refundEnvelope = z.object({ data: myDigitalRefundSchema });
const errorEnvelope = z.object({ error: z.object({ code: z.string() }) });

/** Keys of `common.digital.errors`. */
export type DigitalError =
  | 'offline'
  | 'signedOut'
  | 'rateLimited'
  | 'used'
  | 'ended'
  | 'notReady'
  | 'notFound'
  | 'refundNotAllowed'
  | 'generic';

const offlineNow = () => typeof navigator !== 'undefined' && !navigator.onLine;

function errorOf(status: number, code: string): DigitalError {
  if (status === 401) return 'signedOut';
  if (status === 429) return 'rateLimited';
  if (code === 'DIGITAL_DOWNLOADS_USED') return 'used';
  if (code === 'DIGITAL_ACCESS_ENDED') return 'ended';
  if (code === 'DIGITAL_FILE_NOT_READY') return 'notReady';
  if (code === 'DIGITAL_REFUND_NOT_ALLOWED') return 'refundNotAllowed';
  if (code === 'DIGITAL_ACCESS_NOT_FOUND' || code === 'DIGITAL_FILE_NOT_FOUND') return 'notFound';
  return 'generic';
}

async function failure(res: Response): Promise<{ error: DigitalError }> {
  const json: unknown = await res.json().catch(() => null);
  const parsed = errorEnvelope.safeParse(json);
  return { error: errorOf(res.status, parsed.success ? parsed.data.error.code : '') };
}

/** The buyer's digital items; only one order's with `orderNumber`. */
export async function fetchDigitalItems(
  orderNumber?: string,
): Promise<{ items: MyDigitalItem[] } | { error: DigitalError }> {
  if (offlineNow()) return { error: 'offline' };
  try {
    const query = orderNumber ? `?orderNumber=${encodeURIComponent(orderNumber)}` : '';
    const res = await fetch(`/api/digital/items${query}`, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return failure(res);
    const parsed = listEnvelope.safeParse(await res.json().catch(() => null));
    return parsed.success ? { items: parsed.data.data } : { error: 'generic' };
  } catch {
    return { error: offlineNow() ? 'offline' : 'generic' };
  }
}

/** DG-T14: a 5-minute link; asking again within 5 minutes does not use a download. */
export async function requestDownloadLink(
  accessId: string,
  rootId: string,
): Promise<MyDownloadLink | { error: DigitalError }> {
  if (offlineNow()) return { error: 'offline' };
  try {
    const res = await fetch(
      `/api/digital/items/${encodeURIComponent(accessId)}/files/${encodeURIComponent(rootId)}/link`,
      { method: 'POST', headers: { accept: 'application/json' } },
    );
    if (!res.ok) return failure(res);
    const parsed = linkEnvelope.safeParse(await res.json().catch(() => null));
    return parsed.success ? parsed.data.data : { error: 'generic' };
  } catch {
    return { error: offlineNow() ? 'offline' : 'generic' };
  }
}

/** DG-T13: the key itself. Kept in memory only, never stored. */
export async function revealKey(
  accessId: string,
): Promise<{ value: string } | { error: DigitalError }> {
  if (offlineNow()) return { error: 'offline' };
  try {
    const res = await fetch(`/api/digital/items/${encodeURIComponent(accessId)}/key`, {
      method: 'POST',
      headers: { accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return failure(res);
    const parsed = keyEnvelope.safeParse(await res.json().catch(() => null));
    return parsed.success ? parsed.data.data : { error: 'generic' };
  } catch {
    return { error: offlineNow() ? 'offline' : 'generic' };
  }
}

/** DG-T15: refund of unused items of one order part, at once. */
export async function refundDigitalItems(
  accessIds: readonly string[],
): Promise<MyDigitalRefund | { error: DigitalError }> {
  if (offlineNow()) return { error: 'offline' };
  try {
    const res = await fetch('/api/digital/items/refund', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ accessIds }),
      cache: 'no-store',
    });
    if (!res.ok) return failure(res);
    const parsed = refundEnvelope.safeParse(await res.json().catch(() => null));
    return parsed.success ? parsed.data.data : { error: 'generic' };
  } catch {
    return { error: offlineNow() ? 'offline' : 'generic' };
  }
}
