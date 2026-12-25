import { NextRequest } from 'next/server';
import { proxyWishlist } from '@/features/redesign/wishlist-api-bridge';

/** What a guest saved on this device, added to the account at sign-in. */
export async function POST(req: NextRequest) {
  const payload: unknown = await req.json().catch(() => ({}));
  return proxyWishlist('/merge', 'POST', payload);
}
