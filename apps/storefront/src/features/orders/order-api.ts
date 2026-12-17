import { z } from 'zod';
import {
  documentDownloadSchema,
  orderDetailViewSchema,
  type BuyerCancelRequest,
  type OrderDetailView,
} from '@shopnetic/contracts';

const orderEnvelope = z.object({ data: orderDetailViewSchema });
const downloadEnvelope = z.object({ data: documentDownloadSchema });
const errorEnvelope = z.object({ error: z.object({ code: z.string() }) });

/** Keys of `orders.detail.errors`, and `offline`. */
export type CancelError =
  | 'offline'
  | 'changed'
  | 'notAllowed'
  | 'paymentPending'
  | 'paidNoCancel'
  | 'rateLimited'
  | 'signedOut'
  | 'generic';

/** `null`: there is no such order. Throws on everything else. */
export async function fetchOrder(orderNumber: string): Promise<OrderDetailView | null> {
  const res = await fetch(`/api/orders/${encodeURIComponent(orderNumber)}`, {
    headers: { accept: 'application/json' },
    cache: 'no-store',
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`order ${res.status}`);
  return orderEnvelope.parse(await res.json()).data;
}

export async function cancelParcel(
  orderNumber: string,
  subOrderId: string,
  body: BuyerCancelRequest,
): Promise<{ order: OrderDetailView } | { error: CancelError }> {
  try {
    const res = await fetch(
      `/api/orders/${encodeURIComponent(orderNumber)}/sub-orders/${encodeURIComponent(subOrderId)}/cancel`,
      {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    const json: unknown = await res.json().catch(() => null);
    if (res.ok) {
      const parsed = orderEnvelope.safeParse(json);
      return parsed.success ? { order: parsed.data.data } : { error: 'generic' };
    }
    const failed = errorEnvelope.safeParse(json);
    return { error: cancelError(res.status, failed.success ? failed.data.error.code : '') };
  } catch {
    return { error: navigator.onLine ? 'generic' : 'offline' };
  }
}

function cancelError(status: number, code: string): CancelError {
  if (code === 'CONFLICT') return 'changed';
  // Also when "late" is no longer true.
  if (code === 'INVALID_TRANSITION' || code === 'VALIDATION_ERROR') return 'notAllowed';
  if (code === 'PAYMENT_PENDING') return 'paymentPending';
  // plan/50 SH-T45: the seller part was charged for a carrier label.
  if (code === 'PAID_NO_CANCEL') return 'paidNoCancel';
  if (status === 429) return 'rateLimited';
  if (status === 401) return 'signedOut';
  return 'generic';
}

export type DocumentDownloadError =
  | 'offline'
  | 'notReady'
  | 'notFound'
  | 'rateLimited'
  | 'signedOut'
  | 'generic';

export async function downloadOrderDocument(
  orderNumber: string,
  documentId: string,
): Promise<{ url: string } | { error: DocumentDownloadError }> {
  try {
    const res = await fetch(
      `/api/orders/${encodeURIComponent(orderNumber)}/documents/${encodeURIComponent(documentId)}/download`,
      { headers: { accept: 'application/json' }, cache: 'no-store' },
    );
    const json: unknown = await res.json().catch(() => null);
    if (res.ok) {
      const parsed = downloadEnvelope.safeParse(json);
      return parsed.success ? { url: parsed.data.data.url } : { error: 'generic' };
    }
    const failed = errorEnvelope.safeParse(json);
    return { error: documentError(res.status, failed.success ? failed.data.error.code : '') };
  } catch {
    return { error: navigator.onLine ? 'generic' : 'offline' };
  }
}

function documentError(status: number, code: string): DocumentDownloadError {
  if (status === 409 || code === 'DOCUMENT_NOT_READY') return 'notReady';
  if (status === 404 || code === 'DOCUMENT_NOT_FOUND') return 'notFound';
  if (status === 429) return 'rateLimited';
  if (status === 401) return 'signedOut';
  return 'generic';
}
