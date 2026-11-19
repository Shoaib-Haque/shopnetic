import type { NextRequest } from 'next/server';
import { proxyCheckoutRequest } from '@/features/checkout/checkout-api-bridge';

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const idempotencyKey = req.headers.get('idempotency-key');
  return proxyCheckoutRequest(`/${id}/place`, req, {
    method: 'POST',
    body,
    idempotencyKey,
  });
}
