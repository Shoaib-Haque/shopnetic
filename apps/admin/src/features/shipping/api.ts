import type {
  CreateShippingZoneRequest,
  ShippingAdminView,
  ShippingSettingsView,
  ShippingZoneView,
  UpdateShippingSettingsRequest,
  UpdateShippingZoneRequest,
} from '@shopnetic/contracts';
import { adminApi } from '@/features/admin-api/client';

/** plan/50 SH1: shipping zones and settings through the BFF. */
export const getShipping = (): Promise<ShippingAdminView> => adminApi('/shipping');

export const createZone = (body: CreateShippingZoneRequest): Promise<ShippingZoneView> =>
  adminApi('/shipping/zones', { method: 'POST', body });

export const updateZone = (
  id: string,
  body: UpdateShippingZoneRequest,
): Promise<ShippingZoneView> => adminApi(`/shipping/zones/${id}`, { method: 'PUT', body });

export const deleteZone = async (id: string): Promise<void> => {
  await adminApi(`/shipping/zones/${id}`, { method: 'DELETE' });
};

export const restoreZone = (id: string): Promise<ShippingZoneView> =>
  adminApi(`/shipping/zones/${id}/restore`, { method: 'POST' });

export const updateShippingSettings = (
  body: UpdateShippingSettingsRequest,
): Promise<ShippingSettingsView> => adminApi('/shipping/settings', { method: 'PUT', body });
