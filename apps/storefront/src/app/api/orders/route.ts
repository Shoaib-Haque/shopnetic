import type { NextRequest } from 'next/server';
import { proxyOrdersRequest } from '@/features/checkout/checkout-api-bridge';

export async function GET(req: NextRequest) {
  const search = req.nextUrl.search;
  return proxyOrdersRequest(search, req, { method: 'GET' });
}
