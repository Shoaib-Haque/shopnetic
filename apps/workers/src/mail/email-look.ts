/** plan/54 SR-P14: colour, heading and progress of an email, by its event key. English only, like the texts. */
export type EmailTone = 'good' | 'move' | 'task' | 'alert' | 'neutral';

export interface EmailLook {
  tone: EmailTone;
  /** `null`: the subject is the heading. */
  heading: string | null;
  /** Steps done of Placed, Packed, On its way, Delivered; 0 = no progress bar. */
  steps: number;
}

/** First match wins. */
const TONES: readonly (readonly [RegExp, EmailTone])[] = [
  [/^buyer\.account_deletion\.cancelled/, 'good'],
  [/^buyer\.payment_declined|attempt_failed|pickup_failed|bank_payout_failed/, 'alert'],
  [/health_(at_risk|warning|offers_hidden)|payout_held|hold_expiring|\.overdue/, 'alert'],
  [/no_scan|file_refused|dispute_opened|account_status\.(suspended|banned)/, 'alert'],
  [
    /order_cancelled|parcel_stopped|parcel_returning|account_deletion|removed|password_changed/,
    'neutral',
  ],
  [/rejected|uphold|replacement_sent\.|cashout_cancelled|return_not_sent|declined/, 'neutral'],
  [/^seller\.return_escalation_decided/, 'neutral'],
  [/verify|invite|password_reset|already_registered/, 'task'],
  [/reminder|expiring|access_ending|low_keys|return_coming|return_arrived|label_ready/, 'task'],
  [/return_escalated|appeal_decided|needs_revision/, 'task'],
  [/^buyer\.order_placed|delivered|refund|approved|accepted|payout_sent|hold_released/, 'good'],
  [
    /cashout_paid|digital_(ready|sold)|reinstated|unbanned|offers_restored|replacement_sent/,
    'good',
  ],
];

const HEADINGS: readonly (readonly [RegExp, (vars: Record<string, unknown>) => string | null])[] = [
  [/^buyer\.order_placed$/, () => 'Order placed, thank you!'],
  [/^buyer\.order_confirmed\.(card|cod|carrier)$/, () => 'Your order is confirmed'],
  [/^buyer\.parcel_picked_up\./, () => 'It’s on its way'],
  [/^buyer\.parcel_delivered$/, () => 'Your parcel was delivered'],
  [/^seller\.order_new/, () => 'You have a new order'],
  [
    /^buyer\.(payment|return)_refunded/,
    (v) =>
      typeof v['amountFormatted'] === 'string'
        ? `${v['amountFormatted']} is coming back to you`
        : null,
  ],
  [/^account\.verify_email$/, () => 'Confirm your email'],
];

export function emailLook(
  key: string | undefined,
  vars: Record<string, unknown> = {},
  text = '',
): EmailLook {
  if (!key) return { tone: 'move', heading: null, steps: 0 };
  // One of several boxes: the parcel as a whole is not at this step yet.
  const oneBox = /^Box \d+ of \d+:/m.test(text);
  const steps = oneBox
    ? 0
    : /^buyer\.parcel_picked_up\./.test(key)
      ? 3
      : key === 'buyer.parcel_delivered'
        ? 4
        : 0;
  return {
    tone: TONES.find(([re]) => re.test(key))?.[1] ?? 'move',
    heading: HEADINGS.find(([re]) => re.test(key))?.[1](vars) ?? null,
    steps,
  };
}

/** Button words for a bare address, by its path. */
const LINK_LABELS: readonly (readonly [RegExp, string])[] = [
  [/verify/, 'Confirm my email'],
  [/reset-password/, 'Choose a new password'],
  [/forgot-password/, 'Choose a new password'],
  [/invite/, 'Open the invite'],
  [/login|sign-in/, 'Sign in'],
  [/\/orders\//, 'Open the order'],
  [/\/returns?\//, 'Open the return'],
  [/\/health/, 'See account health'],
  [/\/balance/, 'Open your balance'],
  [/\/wallet/, 'Open your wallet'],
  [/\/points/, 'See your points'],
  [/\/downloads/, 'Open My downloads'],
  [/\/offers/, 'Open your offers'],
  [/\/deliveries/, 'Open deliveries'],
  [/notifications/, 'Notification settings'],
];

export function linkLabel(url: string, label: string | null): string {
  if (label && label !== 'Open it') return label;
  let path = '';
  try {
    path = new URL(url).pathname;
  } catch {
    // Not an address we can read: the general words below.
  }
  return LINK_LABELS.find(([re]) => re.test(path))?.[1] ?? 'Open Shopnetic';
}
