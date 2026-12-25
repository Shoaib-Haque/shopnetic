import type { NextRequest } from 'next/server';
import { proxyNotificationsRequest } from '@/features/checkout/checkout-api-bridge';

export async function GET(req: NextRequest) {
  // A shop member's account also gets shop notices; this bell shows the buyer's only (plan/53 SD-T45).
  const query = new URLSearchParams(req.nextUrl.searchParams);
  query.set('audience', 'buyer');
  return proxyNotificationsRequest(`?${query}`, req, { method: 'GET' });
}
