import { cartEnvelopeSchema } from '@shopnetic/contracts';
import { cartStore } from '@/features/cart/cart-store';

function idempotencyKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * plan/52 RC3: adds one unit of an offer to the cart from a suggestion ("Add both", the cart's
 * "You may also like"). Same call as the product page; on success the header count follows the
 * server's answer. Returns whether the item was added.
 */
export async function addOfferToCart(offerId: string): Promise<boolean> {
  try {
    const res = await fetch('/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey() },
      body: JSON.stringify({ offerId, qty: 1 }),
    });
    if (!res.ok) return false;
    const parsed = cartEnvelopeSchema.safeParse(await res.json().catch(() => null));
    if (parsed.success) cartStore.setItemCount(parsed.data.data.itemCount);
    else void cartStore.refetchSummary();
    return true;
  } catch {
    return false;
  }
}
