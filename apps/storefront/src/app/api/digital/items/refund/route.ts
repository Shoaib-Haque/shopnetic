import type { NextRequest } from 'next/server';
import { proxyDigitalRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/51 DG-T15: "Refund" of unused items, at once. The API checks the body. */
export async function POST(req: NextRequest) {
  const body: unknown = await req.json().catch(() => null);
  return proxyDigitalRequest('/refund', req, { method: 'POST', body });
}
