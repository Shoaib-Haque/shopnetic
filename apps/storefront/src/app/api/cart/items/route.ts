import { NextResponse, type NextRequest } from 'next/server';
import { addToCartSchema } from '@shopnetic/contracts';
import { proxyCartRequest } from '@/features/cart/cart-api-bridge';

export async function POST(req: NextRequest) {
  const json = await req.json().catch(() => null);
  const parsed = addToCartSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', details: parsed.error.issues } },
      { status: 422 },
    );
  }

  return proxyCartRequest('/cart/items', req, {
    method: 'POST',
    body: parsed.data,
    createAnonIfMissing: true,
  });
}
