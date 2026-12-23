import { apiErrorSchema, cartEnvelopeSchema } from '@shopnetic/contracts';
import { cartStore } from '@/features/cart/cart-store';

function idempotencyKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/** `gone`: the offer is no longer sold or has no stock; `failed`: anything else (retry). */
export type AddToCartOutcome = 'added' | 'gone' | 'failed';

/** Cart errors that mean "this offer cannot be bought now", not "try again". */
const GONE_CODES = new Set(['OFFER_NOT_FOUND', 'STOCK_INSUFFICIENT', 'SELLER_NOT_APPROVED']);

/**
 * plan/52 RC3: adds one unit of an offer to the cart from a suggestion ("Add both", "You may also
 * like", "Buy again"). Same call as the product page; on success the header count follows the
 * server's answer.
 */
export async function addOfferToCart(offerId: string): Promise<AddToCartOutcome> {
  try {
    const res = await fetch('/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey() },
      body: JSON.stringify({ offerId, qty: 1 }),
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const error = apiErrorSchema.safeParse(body);
      return res.status === 404 || (error.success && GONE_CODES.has(error.data.error.code))
        ? 'gone'
        : 'failed';
    }
    const parsed = cartEnvelopeSchema.safeParse(body);
    if (parsed.success) cartStore.setItemCount(parsed.data.data.itemCount);
    else void cartStore.refetchSummary();
    return 'added';
  } catch {
    return 'failed';
  }
}
