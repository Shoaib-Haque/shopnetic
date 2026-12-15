import type { NextRequest } from 'next/server';
import { proxyMessagingRequest } from '@/features/checkout/checkout-api-bridge';

type Context = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, ctx: Context) {
  const { id } = await ctx.params;
  const qs = req.nextUrl.searchParams.toString();
  return proxyMessagingRequest(
    `/threads/${encodeURIComponent(id)}/messages${qs ? `?${qs}` : ''}`,
    req,
    { method: 'GET' },
  );
}

export async function POST(req: NextRequest, ctx: Context) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  return proxyMessagingRequest(`/threads/${encodeURIComponent(id)}/messages`, req, {
    method: 'POST',
    body,
  });
}
