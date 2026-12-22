import type { NextRequest } from 'next/server';
import { proxyDigitalRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/51 DG3: "My downloads", or one order's digital items (`?orderNumber=`). */
export async function GET(req: NextRequest) {
  return proxyDigitalRequest(req.nextUrl.search, req, { method: 'GET' });
}
