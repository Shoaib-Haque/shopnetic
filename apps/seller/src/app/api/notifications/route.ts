import type { NextRequest } from 'next/server';
import { callApiRoot } from '@/features/seller-api/bridge';
import { proxyWithBearer } from '@/features/seller-api/proxy-with-bearer';

export async function GET(req: NextRequest) {
  // The seller portal's bell shows shop notices only; the person may also be a buyer (SD-T45).
  const query = new URLSearchParams(req.nextUrl.searchParams);
  query.set('audience', 'seller');
  return proxyWithBearer((accessToken) =>
    callApiRoot(`/notifications/v1?${query}`, { method: 'GET', accessToken }),
  );
}
