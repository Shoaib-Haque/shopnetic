import type { NextRequest } from 'next/server';
import { proxyCheckoutRequest } from '@/features/checkout/checkout-api-bridge';

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; code: string }> },
) {
  const { id, code } = await ctx.params;
  return proxyCheckoutRequest(`/${id}/coupons/${encodeURIComponent(code)}`, req, {
    method: 'DELETE',
  });
}
