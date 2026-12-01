import type { NextRequest } from 'next/server';
import { proxyPointsRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/34 LP7: the buyer's points balance. */
export async function GET(req: NextRequest) {
  return proxyPointsRequest('', req, { method: 'GET' });
}
