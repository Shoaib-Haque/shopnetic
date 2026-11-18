import type { NextRequest } from 'next/server';
import { proxyCartRequest } from '@/features/cart/cart-api-bridge';

export async function GET(req: NextRequest) {
  return proxyCartRequest('/cart/saved-items', req, {
    method: 'GET',
  });
}
