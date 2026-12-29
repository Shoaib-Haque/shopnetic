import {
  adminLabelListSchema,
  carrierBookingSchema,
  type AdminLabelList,
  type AdminLabelListQuery,
  type AdminLabelRow,
  type CarrierBill,
  type LabelCorrection,
  type LostByCarrier,
  type MarkLabelChecked,
  type SwitchToOwnStaff,
} from '@shopnetic/contracts';
import { AdminApiError, adminApi } from '@/features/admin-api/client';

/** The filters the screen sends; the API adds the rest. */
export type LabelFilters = Partial<
  Pick<AdminLabelListQuery, 'status' | 'carrier' | 'day' | 'cursor' | 'attentionReason'>
> & { attention?: boolean };

/** plan/50 SH-T55: carrier labels with cost, through the BFF. A wrong answer is an error. */
export async function listLabels(filters: LabelFilters, limit = 50): Promise<AdminLabelList> {
  const query = new URLSearchParams({ limit: String(limit) });
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '' && value !== false) query.set(key, String(value));
  }
  const parsed = adminLabelListSchema.safeParse(await adminApi(`/shipping/labels?${query}`));
  if (!parsed.success) throw new AdminApiError('INTERNAL', 502);
  return parsed.data;
}

/** The id right after this one: the list goes down by id, so it starts with this very label. */
function justAbove(id: string): string {
  const next = (BigInt(`0x${id.replaceAll('-', '')}`) + 1n).toString(16).padStart(32, '0');
  return next.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/** One label as it is now, `null` when the filters hide it, with the totals above the list. */
export async function listOneLabel(
  id: string,
  filters: LabelFilters,
): Promise<Pick<AdminLabelList, 'attentionCount' | 'owedMinor'> & { row: AdminLabelRow | null }> {
  const page = await listLabels({ ...filters, cursor: justAbove(id) }, 1);
  const { attentionCount, owedMinor } = page;
  return { attentionCount, owedMinor, row: page.items.find((r) => r.id === id) ?? null };
}

async function booked(path: string, body: unknown): Promise<void> {
  const parsed = carrierBookingSchema.safeParse(await adminApi(path, { method: 'POST', body }));
  if (!parsed.success) throw new AdminApiError('INTERNAL', 502);
}

export const voidLabel = async (id: string): Promise<void> => {
  await adminApi(`/shipping/labels/${encodeURIComponent(id)}/void`, { method: 'POST', body: {} });
};

export const correctLabel = (id: string, body: LabelCorrection): Promise<void> =>
  booked(`/shipping/labels/${encodeURIComponent(id)}/correction`, body);

export const payCarrierBill = (body: CarrierBill): Promise<void> =>
  booked('/shipping/carrier-bills', body);

export const switchToOwnStaff = async (boxId: string, body: SwitchToOwnStaff): Promise<void> => {
  await adminApi(`/shipping/boxes/${encodeURIComponent(boxId)}/own-staff`, {
    method: 'POST',
    body,
  });
};

export const markLostByCarrier = async (boxId: string, body: LostByCarrier): Promise<void> => {
  await adminApi(`/shipping/boxes/${encodeURIComponent(boxId)}/lost`, {
    method: 'POST',
    body,
  });
};

export const markLabelChecked = async (labelId: string, body: MarkLabelChecked): Promise<void> => {
  await adminApi(`/shipping/labels/${encodeURIComponent(labelId)}/check`, {
    method: 'POST',
    body,
  });
};

const ERROR_KEYS: Partial<Record<string, string>> = {
  OFFLINE: 'offline',
  CONFLICT: 'stale',
  LABEL_NOT_FOUND: 'gone',
  PARCEL_NOT_FOUND: 'gone',
  NOT_FOUND: 'gone',
  FORBIDDEN: 'forbidden',
  RATE_LIMITED: 'rateLimited',
  CARRIER_NOT_AVAILABLE: 'carrierOff',
  CARRIER_BILL_ABOVE_OWED: 'aboveOwed',
  LABEL_ALREADY_SCANNED: 'alreadyScanned',
  LABEL_PENDING: 'labelPending',
  LABEL_PROVIDER_DOWN: 'providerDown',
  VALIDATION_ERROR: 'invalid',
};

/** Message key under `shipping.labels.errors`. */
export const labelsErrorKey = (err: unknown): string =>
  err instanceof AdminApiError ? (ERROR_KEYS[err.code] ?? 'failed') : 'failed';
