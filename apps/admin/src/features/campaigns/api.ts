import {
  adminCampaignResultsResponseSchema,
  type AdminCampaign,
  type AdminCampaignResultsResponse,
  type CampaignBannerUploadUrlRequest,
  type CampaignCreateBody,
  type CampaignDecideBody,
  type CampaignDecideResult,
  type CampaignEntriesBody,
  type CampaignEntryDetail,
  type CampaignEntryStatus,
  type CampaignOfferPage,
  type CampaignPage,
  type CampaignResultsView,
  type CampaignStatus,
  type CampaignUpdateBody,
  type UploadUrlResponse,
  type ExportFormat,
} from '@shopnetic/contracts';
import { AdminApiError, adminApi } from '@/features/admin-api/client';

/** plan/49 CM1 admin campaigns through the BFF. */
function query(params: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') qs.set(key, String(value));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}
const post = <T>(path: string, body: unknown): Promise<T> =>
  adminApi<T>(`/campaigns${path}`, { method: 'POST', body });

export const listCampaigns = (p: {
  status?: CampaignStatus | undefined;
  q?: string;
  cursor?: string | undefined;
}): Promise<CampaignPage<AdminCampaign>> => adminApi(`/campaigns${query(p)}`, { raw: true });

export const getCampaign = (id: string): Promise<AdminCampaign> => adminApi(`/campaigns/${id}`);

export const createCampaign = (body: CampaignCreateBody): Promise<AdminCampaign> => post('', body);

export const updateCampaign = (id: string, body: CampaignUpdateBody): Promise<AdminCampaign> =>
  adminApi(`/campaigns/${id}`, { method: 'PUT', body });

export const openCampaign = (c: AdminCampaign): Promise<AdminCampaign> =>
  post(`/${c.id}/open`, { expectedUpdatedAt: c.updatedAt });

export const cancelCampaign = (id: string, reason: string): Promise<AdminCampaign> =>
  post(`/${id}/cancel`, { reason });

export const listEntries = (
  id: string,
  p: { status?: CampaignEntryStatus | undefined; q?: string; cursor?: string | undefined },
): Promise<CampaignPage<CampaignEntryDetail>> =>
  adminApi(`/campaigns/${id}/entries${query(p)}`, { raw: true });

export const listOffers = (id: string, q: string, offset: number): Promise<CampaignOfferPage> =>
  adminApi(`/campaigns/${id}/offers${query({ q, offset })}`, { raw: true });

export const inviteOffers = (id: string, body: CampaignEntriesBody): Promise<{ count: number }> =>
  post(`/${id}/invitations`, body);

export const decideEntries = (
  id: string,
  body: CampaignDecideBody,
): Promise<CampaignDecideResult> => post(`/${id}/decide`, body);

export const removeEntry = (entryId: string, reason: string): Promise<{ id: string }> =>
  post(`/entries/${entryId}/remove`, { reason });

export const requestBannerUploadUrl = (
  body: CampaignBannerUploadUrlRequest,
): Promise<UploadUrlResponse> => post('/banner-upload-url', body);

export async function getCampaignResults(
  id: string,
  params: { view: CampaignResultsView; page: number },
): Promise<AdminCampaignResultsResponse> {
  const qs = query({ view: params.view, page: params.page });
  const raw = await adminApi<unknown>(`/campaigns/${id}/results${qs}`);
  return adminCampaignResultsResponseSchema.parse(raw);
}

export async function exportCampaignResultsCsv(
  id: string,
  slug: string,
  view: CampaignResultsView,
  format: ExportFormat = 'csv',
): Promise<void> {
  const qs = query({ view, format });
  let res: Response;
  try {
    res = await fetch(`/api/admin/campaigns/${encodeURIComponent(id)}/results/export${qs}`, {
      method: 'GET',
      cache: 'no-store',
    });
  } catch {
    throw new AdminApiError('OFFLINE', 0);
  }
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    const code =
      body &&
      typeof body === 'object' &&
      'error' in body &&
      body.error &&
      typeof body.error === 'object' &&
      'code' in body.error &&
      typeof body.error.code === 'string'
        ? body.error.code
        : 'INTERNAL';
    throw new AdminApiError(code, res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `campaign-${slug}-${view === 'sellers' ? 'sellers' : 'offers'}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 30_000);
}
