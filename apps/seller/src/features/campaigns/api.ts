import type {
  CampaignAcceptBody,
  CampaignEntriesBody,
  CampaignEntryDetail,
  CampaignOfferPage,
  CampaignPage,
  SellerCampaign,
  SellerCampaignListQuery,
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
