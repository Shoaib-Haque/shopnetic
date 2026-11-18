import type { NextRequest } from 'next/server';
import { proxyCartRequest } from '@/features/cart/cart-api-bridge';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, ctx: RouteContext) {
  const { id } = await ctx.params;
  return proxyCartRequest(`/cart/saved-items/${id}/move-to-cart`, req, {
    method: 'POST',
  });
}
