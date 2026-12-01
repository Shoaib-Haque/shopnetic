import { formatMoney, type BogoRewardKind } from '@shopnetic/contracts';

export interface DealLabelInput {
  buyQty: number;
  getQty: number;
  rewardKind: BogoRewardKind;
  percentBps: number | null;
  amountMinor: number | null;
}

/** Plain-text deal wording for emails (plan/34 BG13): "Buy 2, get 1 free". */
export function dealLabel(d: DealLabelInput, currency = 'USD'): string {
  const head = `Buy ${d.buyQty}, get ${d.getQty}`;
  if (d.rewardKind === 'free') return `${head} free`;
  if (d.rewardKind === 'percent') {
    const pct = (d.percentBps ?? 0) / 100;
    return `${head} at ${Number.isInteger(pct) ? pct : pct.toFixed(2)}% off`;
  }
  return `${head} at ${formatMoney(d.amountMinor ?? 0, currency)} off`;
}
