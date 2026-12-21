import {
  documentDownloadSchema,
  labelFileLinkSchema,
  sellerOrderDetailSchema,
  sellerOrderSettingsSchema,
  sellerOrdersListResponseSchema,
  type LabelBoxSize,
  type ReturnCondition,
  type SellerCancelReason,
  type SellerOrderDetail,
  type SellerOrderSettings,
  type SellerOrderSplitRequest,
  type SellerOrderTab,
  type SellerOrdersPage,
} from '@shopnetic/contracts';
import { z } from 'zod';

/** `OFFLINE` has status 0: no answer at all. */
export class OrdersApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
    this.name = 'OrdersApiError';
  }
}

const errorBodySchema = z.object({ error: z.object({ code: z.string() }) });

export async function request(path: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`/api/seller${path}`, init);
  } catch {
    throw new OrdersApiError('OFFLINE', 0);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const parsed = errorBodySchema.safeParse(body);
    throw new OrdersApiError(parsed.success ? parsed.data.error.code : 'INTERNAL', res.status);
  }
  return body;
}

export function parsed<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new OrdersApiError('INTERNAL', 502);
  return result.data;
}

export const sendJson = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export function parseOrdersPage(body: unknown): SellerOrdersPage | null {
  const result = sellerOrdersListResponseSchema.safeParse(body);
  if (!result.success) return null;
  const { counts, nextCursor } = result.data.meta;
  return {
    data: result.data.data,
    nextCursor,
    counts: {
      to_confirm: counts.to_confirm ?? 0,
      to_pack: counts.to_pack ?? 0,
      waiting_pickup: counts.waiting_pickup ?? 0,
      with_delivery: counts.with_delivery ?? 0,
      delivered: counts.delivered ?? 0,
      cancelled: counts.cancelled ?? 0,
      returned: counts.returned ?? 0,
    },
  };
}

export async function fetchOrders(
  tab: SellerOrderTab,
  q: string,
  cursor?: string,
): Promise<SellerOrdersPage> {
  const params = new URLSearchParams({ tab });
  if (q) params.set('q', q);
  if (cursor) params.set('cursor', cursor);
  const page = parseOrdersPage(await request(`/orders?${params}`));
  if (!page) throw new OrdersApiError('INTERNAL', 502);
  return page;
}

export const orderEnvelopeSchema = z.object({ data: sellerOrderDetailSchema });
const settingsEnvelopeSchema = z.object({ data: sellerOrderSettingsSchema });

export async function fetchOrder(id: string): Promise<SellerOrderDetail> {
  return parsed(orderEnvelopeSchema, await request(`/orders/${id}`)).data;
}

export async function confirmOrder(
  id: string,
  expectedUpdatedAt: string,
): Promise<SellerOrderDetail> {
  const body = await request(`/orders/${id}/confirm`, sendJson('POST', { expectedUpdatedAt }));
  return parsed(orderEnvelopeSchema, body).data;
}

/** Packs one box, or every box that still waits. */
export async function packOrder(
  id: string,
  expectedUpdatedAt: string,
  boxId?: string,
): Promise<SellerOrderDetail> {
  const body = await request(
    `/orders/${id}/pack`,
    sendJson('POST', { expectedUpdatedAt, ...(boxId ? { boxId } : {}) }),
  );
  return parsed(orderEnvelopeSchema, body).data;
}

/** "Send the rest later": these units leave the box and get one of their own. */
export async function splitOrderBox(
  id: string,
  expectedUpdatedAt: string,
  boxId: string,
  items: SellerOrderSplitRequest['items'],
): Promise<SellerOrderDetail> {
  const body = await request(
    `/orders/${id}/split`,
    sendJson('POST', { expectedUpdatedAt, boxId, items }),
  );
  return parsed(orderEnvelopeSchema, body).data;
}

/** The whole order, or one box after another one has left. */
export async function cancelOrder(
  id: string,
  expectedUpdatedAt: string,
  reason: SellerCancelReason,
  note: string,
  boxId?: string,
): Promise<SellerOrderDetail> {
  const body = await request(
    `/orders/${id}/cancel`,
    sendJson('POST', {
      expectedUpdatedAt,
      reason,
      ...(note ? { note } : {}),
      ...(boxId ? { boxId } : {}),
    }),
  );
  return parsed(orderEnvelopeSchema, body).data;
}

export async function receiveOrderBack(
  id: string,
  expectedUpdatedAt: string,
  condition: ReturnCondition,
  boxId?: string,
): Promise<SellerOrderDetail> {
  const body = await request(
    `/orders/${id}/received-back`,
    sendJson('POST', { expectedUpdatedAt, condition, ...(boxId ? { boxId } : {}) }),
  );
  return parsed(orderEnvelopeSchema, body).data;
}

/** "Get label" (plan/50 SH-T37): may charge the buyer's card, buys the label, packs the box. */
export async function requestBoxLabel(
  id: string,
  expectedUpdatedAt: string,
  boxId: string,
  size: LabelBoxSize,
): Promise<SellerOrderDetail> {
  const body = await request(
    `/orders/${encodeURIComponent(id)}/boxes/${encodeURIComponent(boxId)}/label`,
    sendJson('POST', { ...size, expectedUpdatedAt }),
  );
  return parsed(orderEnvelopeSchema, body).data;
}

/** "Void label" (SH-T49): the box waits again. */
export async function voidBoxLabel(
  id: string,
  expectedUpdatedAt: string,
  boxId: string,
): Promise<SellerOrderDetail> {
  const body = await request(
    `/orders/${encodeURIComponent(id)}/boxes/${encodeURIComponent(boxId)}/label/void`,
    sendJson('POST', { expectedUpdatedAt }),
  );
  return parsed(orderEnvelopeSchema, body).data;
}

export const labelLinkEnvelopeSchema = z.object({ data: labelFileLinkSchema });

/** A link to the label file that lives 5 minutes (SH-T44). */
export async function boxLabelLink(id: string, boxId: string): Promise<string> {
  const body = await request(
    `/orders/${encodeURIComponent(id)}/boxes/${encodeURIComponent(boxId)}/label/file`,
  );
  return parsed(labelLinkEnvelopeSchema, body).data.url;
}

export async function saveOrderSettings(autoAcceptOrders: boolean): Promise<SellerOrderSettings> {
  const body = await request('/order-settings', sendJson('PUT', { autoAcceptOrders }));
  return parsed(settingsEnvelopeSchema, body).data;
}

const downloadEnvelopeSchema = z.object({ data: documentDownloadSchema });

export async function downloadOrderDocument(orderId: string, documentId: string): Promise<string> {
  const body = await request(
    `/orders/${encodeURIComponent(orderId)}/documents/${encodeURIComponent(documentId)}/download`,
  );
  return parsed(downloadEnvelopeSchema, body).data.url;
}

export async function downloadPackingSlip(
  orderId: string,
  boxId?: string,
): Promise<{ blob: Blob; filename: string }> {
  let res: Response;
  try {
    res = await fetch(
      `/api/seller/orders/${encodeURIComponent(orderId)}/packing-slip${boxId ? `?boxId=${encodeURIComponent(boxId)}` : ''}`,
    );
  } catch {
    throw new OrdersApiError('OFFLINE', 0);
  }
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    const err = errorBodySchema.safeParse(body);
    throw new OrdersApiError(err.success ? err.data.error.code : 'INTERNAL', res.status);
  }
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  return {
    blob: await res.blob(),
    filename: match?.[1] ?? `packing-slip-${orderId}.pdf`,
  };
}
