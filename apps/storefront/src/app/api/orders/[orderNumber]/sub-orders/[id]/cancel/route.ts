import type { NextRequest } from 'next/server';
import { proxyOrdersRequest } from '@/features/checkout/checkout-api-bridge';

type Context = { params: Promise<{ orderNumber: string; id: string }> };

export async function POST(req: NextRequest, ctx: Context) {
  const { orderNumber, id } = await ctx.params;
  // The API checks the body; an unreadable one is refused there.
  const body: unknown = await req.json().catch(() => null);
  return proxyOrdersRequest(
    `/${encodeURIComponent(orderNumber)}/sub-orders/${encodeURIComponent(id)}/cancel`,
    req,
    { method: 'POST', body },
  );
}
