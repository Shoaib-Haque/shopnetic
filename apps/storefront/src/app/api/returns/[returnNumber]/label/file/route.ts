import type { NextRequest } from 'next/server';
import { proxyReturnsRequest } from '@/features/checkout/checkout-api-bridge';

type Context = { params: Promise<{ returnNumber: string }> };

/** plan/50 SH-T78: a link to the return label that lives 5 minutes. */
export async function GET(req: NextRequest, ctx: Context) {
  const { returnNumber } = await ctx.params;
  return proxyReturnsRequest(`/returns/${encodeURIComponent(returnNumber)}/label/file`, req, {
    method: 'GET',
  });
}
