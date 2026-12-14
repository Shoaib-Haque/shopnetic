import type { NextRequest } from 'next/server';
import { proxyCheckoutRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/47 RT4 (RT-P5): "Use wallet balance" on or off. */
export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  return proxyCheckoutRequest(`/${id}/wallet`, req, { method: 'PUT', body });
}
