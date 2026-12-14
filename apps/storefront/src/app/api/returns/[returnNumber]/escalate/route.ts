import type { NextRequest } from 'next/server';
import { escalateReturnRequestSchema } from '@shopnetic/contracts';
import { proxyReturnsRequest } from '@/features/checkout/checkout-api-bridge';

type Context = { params: Promise<{ returnNumber: string }> };

/** plan/47 RT5 (RT-D11): "Ask Shopnetic to review" a rejected return. */
export async function POST(req: NextRequest, ctx: Context) {
  const { returnNumber } = await ctx.params;
  let raw: unknown = null;
  try {
    raw = await req.json();
  } catch {
    raw = null;
  }
  const parsed = escalateReturnRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { error: { code: 'VALIDATION_ERROR', message: 'Invalid request', status: 422 } },
      { status: 422 },
    );
  }
  return proxyReturnsRequest(`/returns/${encodeURIComponent(returnNumber)}/escalate`, req, {
    method: 'POST',
    body: parsed.data,
  });
}
