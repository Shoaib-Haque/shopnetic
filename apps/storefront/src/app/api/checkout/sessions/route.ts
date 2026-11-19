import type { NextRequest } from 'next/server';
import { proxyCheckoutRequest } from '@/features/checkout/checkout-api-bridge';

export async function POST(req: NextRequest) {
  return proxyCheckoutRequest('', req, { method: 'POST' });
}
