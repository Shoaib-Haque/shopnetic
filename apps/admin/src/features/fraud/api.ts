import type {
  AdminFraudApproveBody,
  AdminFraudCancelBody,
  AdminFraudCheckDetail,
  AdminFraudCheckListResponse,
  AdminFraudDecisionResponse,
  AdminFraudSalesJumpsResponse,
  AdminFraudSetting,
  AdminFraudSettingsResponse,
  AdminFraudSettingUpdateBody,
  FraudCheckTab,
  FraudSettingKey,
} from '@shopnetic/contracts';
import { adminApi } from '@/features/admin-api/client';

/** plan/55 FR2: order checks and limits through the BFF. */
export function listChecks(q: {
  tab: FraudCheckTab;
  q: string;
  cursor?: string | undefined;
}): Promise<AdminFraudCheckListResponse> {
  const params = new URLSearchParams({ tab: q.tab });
  if (q.q) params.set('q', q.q);
  if (q.cursor) params.set('cursor', q.cursor);
  return adminApi(`/fraud/checks?${params.toString()}`);
}

export const getCheck = (orderId: string): Promise<AdminFraudCheckDetail> =>
  adminApi(`/fraud/checks/${orderId}`, { priority: 'high' });

export const approveCheck = (
  orderId: string,
  body: AdminFraudApproveBody,
): Promise<AdminFraudDecisionResponse> =>
  adminApi(`/fraud/checks/${orderId}/approve`, { method: 'POST', body });

export const cancelCheck = (
  orderId: string,
  body: AdminFraudCancelBody,
): Promise<AdminFraudDecisionResponse> =>
  adminApi(`/fraud/checks/${orderId}/cancel`, { method: 'POST', body });

export const getFraudSettings = (): Promise<AdminFraudSettingsResponse> =>
  adminApi('/fraud/settings');

export const getSalesJumps = (): Promise<AdminFraudSalesJumpsResponse> =>
  adminApi('/fraud/sales-jumps');

export const setFraudSetting = (
  key: FraudSettingKey,
  body: AdminFraudSettingUpdateBody,
): Promise<AdminFraudSetting> => adminApi(`/fraud/settings/${key}`, { method: 'PUT', body });
