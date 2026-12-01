import type { NextRequest } from 'next/server';
import { proxyPointsRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/34 CI1: daily check-in. */
export async function POST(req: NextRequest) {
  return proxyPointsRequest('/check-in', req, { method: 'POST', body: {} });
}
