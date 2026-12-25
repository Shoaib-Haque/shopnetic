import {
  sellerCampaignResultsResponseSchema,
  type CampaignAcceptBody,
  type CampaignEntriesBody,
  type CampaignEntryDetail,
  type CampaignOfferPage,
  type CampaignPage,
  type SellerCampaign,
  type SellerCampaignListQuery,
  type SellerCampaignResultsResponse,
  type ExportFormat,
} from '@shopnetic/contracts';

/** plan/49 CM1 platform campaigns through the seller BFF. */
export class SellerCampaignError extends Error {
  constructor(
    readonly code: string,
    /** Broken lines of an application: `entries.<index>.<field>` and the rule. */
    readonly issues: readonly { field: string; rule: string }[] = [],
  ) {
    super(code);
    this.name = 'SellerCampaignError';
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/seller/campaigns${path}`, {
      cache: 'no-store',
      ...(body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }),
    });
  } catch {
    throw new SellerCampaignError('OFFLINE');
  }
  const payload: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = (
      payload as { error?: { code?: string; errors?: { field: string; rule: string }[] } } | null
    )?.error;
    throw new SellerCampaignError(error?.code ?? 'INTERNAL', error?.errors ?? []);
  }
  // A 200 without data (a broken proxy) is a failure, not an empty page.
  if (typeof payload !== 'object' || payload === null || !('data' in payload)) {
    throw new SellerCampaignError('INTERNAL');
  }
  return payload as T;
}

export function listCampaigns(
  tab: SellerCampaignListQuery['tab'],
  cursor?: string,
): Promise<CampaignPage<SellerCampaign>> {
  const qs = new URLSearchParams({ tab, ...(cursor ? { cursor } : {}) });
  return call(`?${qs.toString()}`);
}

export const getCampaign = async (id: string): Promise<SellerCampaign> =>
  (await call<{ data: SellerCampaign }>(`/${id}`)).data;

export const listEntries = (
  id: string,
  cursor?: string,
): Promise<CampaignPage<CampaignEntryDetail>> =>
  call(`/${id}/entries${cursor ? `?cursor=${cursor}` : ''}`);

export function listOffers(id: string, q: string, offset: number): Promise<CampaignOfferPage> {
  const qs = new URLSearchParams({ offset: String(offset), ...(q ? { q } : {}) });
  return call(`/${id}/offers?${qs.toString()}`);
}

export const applyToCampaign = (id: string, body: CampaignEntriesBody): Promise<unknown> =>
  call(`/${id}/entries`, body);

export const acceptInvitation = (entryId: string, body: CampaignAcceptBody): Promise<unknown> =>
  call(`/entries/${entryId}/accept`, body);

export const withdrawEntry = (entry: CampaignEntryDetail): Promise<unknown> =>
  call(`/entries/${entry.id}/withdraw`, { expectedUpdatedAt: entry.updatedAt });

/** Message key under `campaigns.errors` for a failed action. */
export function campaignErrorKey(err: unknown): string {
  const code = err instanceof SellerCampaignError ? err.code : '';
  if (code === 'OFFLINE') return 'offline';
  if (code === 'CONFLICT') return 'stale';
  if (code === 'CAMPAIGN_CLOSED') return 'closed';
  return 'failed';
}

export async function getSellerCampaignResults(
  id: string,
  page: number,
): Promise<SellerCampaignResultsResponse> {
  const qs = new URLSearchParams({ page: String(page) });
  const raw = await call<{ data: unknown }>(`/${id}/results?${qs.toString()}`);
  return sellerCampaignResultsResponseSchema.parse(raw.data);
}

export async function exportSellerCampaignResultsCsv(
  id: string,
  slug: string,
  format: ExportFormat = 'csv',
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(
      `/api/seller/campaigns/${encodeURIComponent(id)}/results/export?format=${format}`,
      {
        method: 'GET',
        cache: 'no-store',
      },
    );
  } catch {
    throw new SellerCampaignError('OFFLINE');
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
    throw new SellerCampaignError(code);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `campaign-${slug}-results.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 30_000);
}
