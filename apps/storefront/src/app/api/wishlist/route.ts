import { NextRequest, NextResponse } from 'next/server';
import { proxyWishlist } from '@/features/redesign/wishlist-api-bridge';

export async function GET() {
  return proxyWishlist('', 'GET');
}

export async function POST(req: NextRequest) {
  const payload: unknown = await req.json().catch(() => ({}));
  return proxyWishlist('', 'POST', payload);
}

export async function DELETE(req: NextRequest) {
  const productId = req.nextUrl.searchParams.get('productId') ?? '';
  if (!productId) {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', message: 'productId required.', status: 400 } },
      { status: 400 },
    );
  }
  return proxyWishlist(`/${encodeURIComponent(productId)}`, 'DELETE');
}
