import type { AppliedDealView, DealNudgeView } from '@shopnetic/contracts';
import type { AppliedDealResult, BogoDealForEval, DealNudgeResult } from './bogo-eval.js';

function rewardFields(
  deal: BogoDealForEval,
): Pick<AppliedDealView, 'buyQty' | 'getQty' | 'rewardKind' | 'percentBps' | 'amountMinor'> {
  return {
    buyQty: deal.buyQty,
    getQty: deal.getQty,
    rewardKind: deal.rewardKind,
    percentBps: deal.percentBps,
    amountMinor: deal.amountMinor !== null ? Number(deal.amountMinor) : null,
  };
}

/** Shared by cart and checkout (BG11). `getLineIds` are the ids of the lines given to the engine. */
export function toAppliedDealView(a: AppliedDealResult): AppliedDealView {
  return {
    dealId: a.deal.id,
    name: a.deal.name,
    ownerType: a.deal.ownerType,
    sellerId: a.deal.sellerId,
    sellerName: a.deal.sellerName,
    ...rewardFields(a.deal),
    sets: a.sets,
    discountMinor: Number(a.discountMinor),
    getLineIds: [...a.perLine.keys()].sort(),
  };
}

export function toDealNudgeView(n: DealNudgeResult): DealNudgeView {
  return {
    dealId: n.deal.id,
    name: n.deal.name,
    ownerType: n.deal.ownerType,
    sellerId: n.deal.sellerId,
    sellerName: n.deal.sellerName,
    ...rewardFields(n.deal),
    missingBuyQty: n.missingBuyQty,
    missingGetQty: n.missingGetQty,
    getProductIds: n.deal.getProducts.map((p) => p.productId),
    targetProduct: n.targetProduct,
    getProductTitle: n.getProductTitle,
  };
}
