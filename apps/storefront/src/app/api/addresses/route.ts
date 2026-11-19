import type { NextRequest } from 'next/server';
import { proxyAddressRequest } from '@/features/checkout/checkout-api-bridge';

export async function GET(req: NextRequest) {
  return proxyAddressRequest('', req, { method: 'GET' });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  return proxyAddressRequest('', req, { method: 'POST', body });
}
