import {
  type AdminSlotItem,
  type AdminSlotListResponse,
  type SlotImageUploadUrlRequest,
  type SlotItemCreateBody,
  type SlotItemUpdateBody,
  type SlotKind,
  type SlotStateFilter,
  type UploadUrlResponse,
} from '@shopnetic/contracts';
import { adminApi } from '@/features/admin-api/client';

/** plan/49 CM-T50: admin storefront slots through the BFF. */
export function listSlots(p: {
  slot: SlotKind;
  state: SlotStateFilter;
  cursor?: string | undefined;
}): Promise<AdminSlotListResponse> {
  const qs = new URLSearchParams({ slot: p.slot, state: p.state });
  if (p.cursor) qs.set('cursor', p.cursor);
  return adminApi(`/slots?${qs.toString()}`);
}

/** Every item of one state, page by page (a slot has a handful). */
export async function listAllSlots(
  slot: SlotKind,
  state: SlotStateFilter,
): Promise<AdminSlotItem[]> {
  const items: AdminSlotItem[] = [];
  let cursor: string | undefined;
  do {
    const page = await listSlots({ slot, state, cursor });
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return items;
}

export const createSlotItem = (body: SlotItemCreateBody): Promise<AdminSlotItem> =>
  adminApi('/slots', { method: 'POST', body });

export const updateSlotItem = (id: string, body: SlotItemUpdateBody): Promise<AdminSlotItem> =>
  adminApi(`/slots/${id}`, { method: 'PUT', body });

export const orderSlotItems = (slot: SlotKind, itemIds: string[]): Promise<{ ordered: number }> =>
  adminApi('/slots/order', { method: 'PUT', body: { slot, itemIds } });

export const endSlotItemNow = (item: AdminSlotItem): Promise<AdminSlotItem> =>
  adminApi(`/slots/${item.id}/end-now`, {
    method: 'POST',
    body: { expectedUpdatedAt: item.updatedAt },
  });

export const deleteSlotItem = (id: string): Promise<{ id: string }> =>
  adminApi(`/slots/${id}`, { method: 'DELETE' });

export const requestSlotImageUploadUrl = (
  body: SlotImageUploadUrlRequest,
): Promise<UploadUrlResponse> => adminApi('/slots/image-upload-url', { method: 'POST', body });
