import { NextResponse, type NextRequest } from 'next/server';
import { updateCartItemQtySchema } from '@shopnetic/contracts';
import { proxyCartRequest } from '@/features/cart/cart-api-bridge';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  const { id } = await ctx.params;
  const json = await req.json().catch(() => null);
  const parsed = updateCartItemQtySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', details: parsed.error.issues } },
      { status: 422 },
    );
  }

  return proxyCartRequest(`/cart/items/${id}`, req, {
    method: 'PATCH',
    body: parsed.data,
  });
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  const { id } = await ctx.params;
  return proxyCartRequest(`/cart/items/${id}`, req, {
    method: 'DELETE',
  });
}
