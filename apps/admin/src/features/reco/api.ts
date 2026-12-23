import type {
  AdminRecoHiddenListResponse,
  AdminRecoHiddenProduct,
  AdminRecoHideBody,
  AdminRecoJobRunsResponse,
  AdminRecoLookupResponse,
  AdminRecoRailSetting,
  AdminRecoRailUpdateBody,
  AdminRecoSettingsResponse,
  RecoRail,
} from '@shopnetic/contracts';
import { adminApi } from '@/features/admin-api/client';

/** plan/52 RC5: the admin "Suggestions" page through the BFF. */
export const getRecoSettings = (): Promise<AdminRecoSettingsResponse> => adminApi('/reco/settings');

export const setRecoRail = (
  rail: RecoRail,
  body: AdminRecoRailUpdateBody,
): Promise<AdminRecoRailSetting> => adminApi(`/reco/settings/${rail}`, { method: 'PUT', body });

export function listHidden(cursor?: string): Promise<AdminRecoHiddenListResponse> {
  const qs = cursor ? `?${new URLSearchParams({ cursor }).toString()}` : '';
  return adminApi(`/reco/hidden${qs}`);
}

export const getHidden = (productId: string): Promise<AdminRecoHiddenProduct> =>
  adminApi(`/reco/hidden/${productId}`, { priority: 'high' });

export const hideProduct = (body: AdminRecoHideBody): Promise<AdminRecoHiddenProduct> =>
  adminApi('/reco/hidden', { method: 'POST', body });

export const unhideProduct = (productId: string): Promise<{ productId: string }> =>
  adminApi(`/reco/hidden/${productId}`, { method: 'DELETE' });

export const lookupProduct = (productId: string): Promise<AdminRecoLookupResponse> =>
  adminApi(`/reco/lookup?${new URLSearchParams({ productId }).toString()}`);

export const getJobRuns = (): Promise<AdminRecoJobRunsResponse> => adminApi('/reco/job-runs');
