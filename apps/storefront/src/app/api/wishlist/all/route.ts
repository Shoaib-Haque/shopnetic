import { proxyWishlist } from '@/features/redesign/wishlist-api-bridge';

/** "Clear all" on the wishlist page. Its own path, so a missing product id never empties a list. */
export async function DELETE() {
  return proxyWishlist('', 'DELETE');
}
