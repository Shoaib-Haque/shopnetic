import { NextResponse, type NextRequest } from 'next/server';
import { serverEnv } from '@/config/server-env';
import { proxyBuyerApiRequest } from '@/features/checkout/checkout-api-bridge';

export async function GET(req: NextRequest): Promise<NextResponse> {
  const res = await proxyBuyerApiRequest(`${serverEnv.API_BASE_URL}/payments/v1/me/cards`, req, {
    method: 'GET',
  });
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
