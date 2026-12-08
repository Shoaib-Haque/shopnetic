'use client';
import { taxCodeOptionSchema, type TaxCodeOption } from '@shopnetic/contracts';
import { z } from 'zod';
import { adminApi } from '@/features/admin-api/client';

const listSchema = z.array(taxCodeOptionSchema);

let cached: Promise<TaxCodeOption[]> | null = null;

/** Stripe's tax code list (plan/33 TX-T4). Read once per page load; a failure is not kept. */
export function listTaxCodes(): Promise<TaxCodeOption[]> {
  if (!cached) {
    cached = Promise.resolve()
      .then(() => adminApi<unknown>('/tax-codes'))
      .then((raw) => listSchema.parse(raw))
      .catch((e: unknown) => {
        cached = null;
        throw e;
      });
  }
  return cached;
}

/** Tests only: forget the cached list. */
export function resetTaxCodesCache(): void {
  cached = null;
}
