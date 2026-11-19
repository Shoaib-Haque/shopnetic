import type { NextRequest } from 'next/server';
import { proxyCheckoutRequest } from '@/features/checkout/checkout-api-bridge';

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return proxyCheckoutRequest(`/${id}`, req, { method: 'GET' });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return proxyCheckoutRequest(`/${id}`, req, { method: 'DELETE' });
}
