import type { NextRequest } from 'next/server';
import { proxyMessagingRequest } from '@/features/checkout/checkout-api-bridge';

type Context = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, ctx: Context) {
  const { id } = await ctx.params;
  return proxyMessagingRequest(`/threads/${encodeURIComponent(id)}/report`, req, {
    method: 'POST',
  });
}
