import type { NextRequest } from 'next/server';
import { proxyReturnsRequest } from '@/features/checkout/checkout-api-bridge';

type Context = { params: Promise<{ orderNumber: string; subOrderId: string }> };

export async function POST(req: NextRequest, ctx: Context) {
  const { orderNumber, subOrderId } = await ctx.params;
  const body: unknown = await req.json().catch(() => null);
  return proxyReturnsRequest(
    `/orders/${encodeURIComponent(orderNumber)}/parcels/${encodeURIComponent(subOrderId)}/returns/preview`,
    req,
    { method: 'POST', body },
  );
}
