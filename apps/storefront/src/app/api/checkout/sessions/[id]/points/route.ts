import type { NextRequest } from 'next/server';
import { proxyCheckoutRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/34 LP4: "Use points" (0 removes them). */
export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  return proxyCheckoutRequest(`/${id}/points`, req, { method: 'PUT', body });
}
