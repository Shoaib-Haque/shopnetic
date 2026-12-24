import {
  PAYOUT_BANK_CHANGE_HOLD_HOURS,
  PAYOUT_MINIMUM_MINOR,
  PAYOUT_OWED_OVERDUE_DAYS,
  type PayoutIneligibleReason,
} from '@shopnetic/contracts';

/** Everything `payoutEligibility` needs, read by the caller (plan/45 PO-T9, PO-T10). */
export interface PayoutEligibilityInput {
  /** `seller.seller.status`. */
  sellerStatus: string;
  /** `seller.seller.stripe_payouts_enabled` (payouts enabled and both capabilities active, plan/44 SP-T27). */
  stripePayoutsEnabled: boolean;
  /** Balance of `seller_available` (may be below 0). */
  availableMinor: bigint;
  /** Balance of `seller_receivable` (what the seller owes, ≥ 0). */
  owedMinor: bigint;
  /** The seller's payout setting row; `null` when there is none (all defaults). */
  setting: {
    hold: boolean;
    owedSince: Date | null;
    bankChangedAt: Date | null;
    /** plan/53 SD-P11: staff let the run pay this seller while suspended. */
    payWhileSuspended?: boolean;
  } | null;
  /** Global "Pause all payouts" switch (PO-D9). */
  paused: boolean;
  /** The seller accepted the current payout terms version (PO-D11); `true` when no terms exist. */
  termsAccepted: boolean;
  now: Date;
}

export interface PayoutEligibility {
  /** Available minus owed; escrow and reserve are never payable (PO-T9). */
  payableMinor: bigint;
  eligible: boolean;
  /** Every reason that applies, in the order of PAYOUT_INELIGIBLE_REASONS. */
  reasons: PayoutIneligibleReason[];
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Pure: which reasons stop a payout now, and how much could be paid (plan/45 PO-T10). */
export function payoutEligibility(input: PayoutEligibilityInput): PayoutEligibility {
  const { setting, now } = input;
  const payableMinor = input.availableMinor - input.owedMinor;
  const reasons: PayoutIneligibleReason[] = [];

  if (input.paused) reasons.push('payouts_paused');
  if (setting?.hold) reasons.push('seller_held');
  if (input.sellerStatus === 'suspended' && setting?.payWhileSuspended !== true) {
    reasons.push('seller_suspended');
  }
  if (
    input.owedMinor > 0n &&
    setting?.owedSince &&
    now.getTime() - setting.owedSince.getTime() > PAYOUT_OWED_OVERDUE_DAYS * DAY_MS
  ) {
    reasons.push('owed_overdue');
  }
  if (!input.stripePayoutsEnabled) reasons.push('stripe_not_ready');
  if (!input.termsAccepted) reasons.push('terms_not_accepted');
  if (
    setting?.bankChangedAt &&
    now.getTime() - setting.bankChangedAt.getTime() < PAYOUT_BANK_CHANGE_HOLD_HOURS * HOUR_MS
  ) {
    reasons.push('bank_changed_recently');
  }
  if (payableMinor <= 0n) reasons.push('nothing_to_pay');
  else if (payableMinor < BigInt(PAYOUT_MINIMUM_MINOR)) reasons.push('below_minimum');

  return { payableMinor, eligible: reasons.length === 0, reasons };
}
