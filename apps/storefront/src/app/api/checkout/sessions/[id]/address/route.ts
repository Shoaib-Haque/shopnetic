import type { NextRequest } from 'next/server';
import { proxyCheckoutRequest } from '@/features/checkout/checkout-api-bridge';

export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  return proxyCheckoutRequest(`/${id}/address`, req, { method: 'PUT', body });
}
