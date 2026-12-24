import {
  shopPolicyResponseSchema,
  type ShopPolicy,
  type ShopPolicyFields,
} from '@shopnetic/contracts';

type ContactField = 'returnNote' | 'ownText';

/** A failed policy call: the HTTP status and, for a 422, the fields with contact details. */
export class ShopPolicyApiError extends Error {
  constructor(
    readonly status: number,
    readonly contactFields: ContactField[] = [],
  ) {
    super(`shop policy request failed: ${status}`);
    this.name = 'ShopPolicyApiError';
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** `errors[].field` of a 422 `CONTACT_DETAILS_NOT_ALLOWED` (plan/53 SD-T19). */
function contactFieldsOf(body: unknown): ContactField[] {
  if (!isRecord(body) || !isRecord(body['error'])) return [];
  const err = body['error'];
  // The RFC-9457 envelope lists field issues under `errors` (plan/08 section 4).
  if (err['code'] !== 'CONTACT_DETAILS_NOT_ALLOWED' || !Array.isArray(err['errors'])) return [];
  const out: ContactField[] = [];
  for (const f of err['errors']) {
    if (!isRecord(f)) continue;
    if (f['field'] === 'policy.returnNote') out.push('returnNote');
    if (f['field'] === 'policy.ownText') out.push('ownText');
  }
  return out;
}

async function policyOf(res: Response): Promise<ShopPolicy | null> {
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ShopPolicyApiError(res.status, contactFieldsOf(json));
  const parsed = shopPolicyResponseSchema.safeParse(isRecord(json) ? json['data'] : null);
  if (!parsed.success) throw new ShopPolicyApiError(502);
  return parsed.data.policy;
}

export async function fetchShopPolicy(): Promise<ShopPolicy | null> {
  return policyOf(await fetch('/api/seller/me/policy', { cache: 'no-store' }));
}

export async function saveShopPolicy(
  policy: ShopPolicyFields,
  expectedVersion: number,
): Promise<ShopPolicy> {
  const res = await fetch('/api/seller/me/policy', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ policy, expectedVersion }),
  });
  const p = await policyOf(res);
  if (!p) throw new ShopPolicyApiError(502);
  return p;
}
