import {
  sellerBusinessAddressSchema,
  type SellerBusinessAddress,
  type WarehouseAddress,
} from '@shopnetic/contracts';

/** The form's text values; empty strings until typed. */
export interface BusinessAddressDraft {
  country: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  postalCode: string;
}

export type BusinessAddressField = keyof BusinessAddressDraft;

/** Message keys under `businessAddress.err`. */
export type BusinessAddressErrorKey =
  | 'countryRequired'
  | 'line1Required'
  | 'cityRequired'
  | 'postalRequired'
  | 'postalInvalid'
  | 'tooLong';

export const EMPTY_BUSINESS_ADDRESS: BusinessAddressDraft = {
  country: '',
  line1: '',
  line2: '',
  city: '',
  state: '',
  postalCode: '',
};

export function draftFromAddress(a: WarehouseAddress | null | undefined): BusinessAddressDraft {
  if (!a) return EMPTY_BUSINESS_ADDRESS;
  return {
    country: a.country,
    line1: a.line1,
    line2: a.line2 ?? '',
    city: a.city,
    state: a.state ?? '',
    postalCode: a.postalCode,
  };
}

function toPayload(d: BusinessAddressDraft) {
  return {
    country: d.country.trim().toUpperCase(),
    line1: d.line1,
    ...(d.line2.trim() ? { line2: d.line2 } : {}),
    city: d.city,
    ...(d.state.trim() ? { state: d.state } : {}),
    postalCode: d.postalCode,
  };
}

export const isBusinessAddressField = (k: string): k is BusinessAddressField =>
  k in EMPTY_BUSINESS_ADDRESS;

const REQUIRED_KEY: Partial<Record<BusinessAddressField, BusinessAddressErrorKey>> = {
  country: 'countryRequired',
  line1: 'line1Required',
  city: 'cityRequired',
  postalCode: 'postalRequired',
};

/**
 * Checks the draft with the same schema the API uses (plan/46 INV-D11, FE/BE parity) and maps
 * each failure to one message key per field.
 */
export function validateBusinessAddress(
  d: BusinessAddressDraft,
):
  | { ok: true; value: SellerBusinessAddress }
  | { ok: false; errors: Partial<Record<BusinessAddressField, BusinessAddressErrorKey>> } {
  const parsed = sellerBusinessAddressSchema.safeParse(toPayload(d));
  if (parsed.success) return { ok: true, value: parsed.data };
  const errors: Partial<Record<BusinessAddressField, BusinessAddressErrorKey>> = {};
  for (const issue of parsed.error.issues) {
    const f = issue.path[0];
    if (typeof f !== 'string' || !isBusinessAddressField(f) || errors[f]) continue;
    if (issue.code === 'too_big') errors[f] = 'tooLong';
    else if (issue.code === 'custom' && f === 'postalCode') errors[f] = 'postalInvalid';
    else errors[f] = REQUIRED_KEY[f] ?? 'tooLong';
  }
  return { ok: false, errors };
}
