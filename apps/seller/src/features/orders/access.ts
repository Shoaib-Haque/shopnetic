import type { SellerStatus } from '@shopnetic/contracts';

/** A suspended or leaving seller still fulfils what was sold (plan/42 section 10). */
export function canSeeOrders(status: SellerStatus): boolean {
  return status !== 'draft' && status !== 'in_review';
}
