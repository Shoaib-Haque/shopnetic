import type { NextRequest } from 'next/server';
import { proxyAddressRequest } from '@/features/checkout/checkout-api-bridge';

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  return proxyAddressRequest(`/${id}`, req, { method: 'PATCH', body });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  return proxyAddressRequest(`/${id}`, req, { method: 'DELETE', body });
}
