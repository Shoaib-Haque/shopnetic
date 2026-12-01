import type { NextRequest } from 'next/server';
import { proxyPointsRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/34 LP7: the buyer's points history, newest first. */
export async function GET(req: NextRequest) {
  const search = req.nextUrl.search;
  return proxyPointsRequest(`/entries${search}`, req, { method: 'GET' });
}
