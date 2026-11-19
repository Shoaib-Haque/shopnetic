import type { NextRequest } from 'next/server';
import { proxyOrdersRequest } from '@/features/checkout/checkout-api-bridge';

export async function GET(req: NextRequest, ctx: { params: Promise<{ orderNumber: string }> }) {
  const { orderNumber } = await ctx.params;
  return proxyOrdersRequest(`/${encodeURIComponent(orderNumber)}`, req, {
    method: 'GET',
  });
}
