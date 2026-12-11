import type { NextRequest } from 'next/server';
import { proxyReturnsRequest } from '@/features/checkout/checkout-api-bridge';

type Context = { params: Promise<{ returnNumber: string }> };

export async function GET(req: NextRequest, ctx: Context) {
  const { returnNumber } = await ctx.params;
  return proxyReturnsRequest(`/returns/${encodeURIComponent(returnNumber)}`, req, {
    method: 'GET',
  });
}
