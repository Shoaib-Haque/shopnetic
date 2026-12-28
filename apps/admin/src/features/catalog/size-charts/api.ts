import type {
  CreateSizeChartRequest,
  SizeChart,
  SizeChartListStatus,
  UpdateSizeChartRequest,
} from '@shopnetic/contracts';
import { adminApi } from '@/features/admin-api/client';

/** plan/54 SR-T22: size tables through the BFF. */
export const listSizeCharts = (status: SizeChartListStatus): Promise<SizeChart[]> =>
  adminApi(`/size-charts?status=${status}`);

export const getSizeChart = (id: string): Promise<SizeChart> =>
  adminApi(`/size-charts/${id}`, { priority: 'high' });

export const createSizeChart = (body: CreateSizeChartRequest): Promise<SizeChart> =>
  adminApi('/size-charts', { method: 'POST', body });

export const updateSizeChart = (id: string, body: UpdateSizeChartRequest): Promise<SizeChart> =>
  adminApi(`/size-charts/${id}`, { method: 'PATCH', body });

export const deleteSizeChart = (id: string): Promise<void> =>
  adminApi(`/size-charts/${id}`, { method: 'DELETE' });

export const restoreSizeChart = (id: string): Promise<SizeChart> =>
  adminApi(`/size-charts/${id}/restore`, { method: 'POST' });
