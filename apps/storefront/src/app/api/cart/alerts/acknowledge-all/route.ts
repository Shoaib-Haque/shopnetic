import type { NextRequest } from 'next/server';
import { proxyCartRequest } from '@/features/cart/cart-api-bridge';

export async function POST(req: NextRequest) {
  return proxyCartRequest('/alerts/acknowledge-all', req, {
    method: 'POST',
  });
}
