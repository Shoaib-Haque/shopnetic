/**
 * US states with a state sales tax, plus DC (plan/33 TX-D2). Not listed: AK, DE, MT, NH, OR
 * (no state sales tax). Two-letter codes as Stripe Tax expects them.
 */
export const US_SALES_TAX_STATES = [
  'AL',
  'AR',
  'AZ',
  'CA',
  'CO',
  'CT',
  'DC',
  'FL',
  'GA',
  'HI',
  'IA',
  'ID',
  'IL',
  'IN',
  'KS',
  'KY',
  'LA',
  'MA',
  'MD',
  'ME',
  'MI',
  'MN',
  'MO',
  'MS',
  'NC',
  'ND',
  'NE',
  'NJ',
  'NM',
  'NV',
  'NY',
  'OH',
  'OK',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VA',
  'VT',
  'WA',
  'WI',
  'WV',
  'WY',
] as const;

export type UsSalesTaxState = (typeof US_SALES_TAX_STATES)[number];

/** States without a state sales tax: buyers there pay $0 (plan/33 TX-D2). */
export const US_NO_SALES_TAX_STATES = ['AK', 'DE', 'MT', 'NH', 'OR'] as const;

/** Re-exported for scripts; the source is `@shopnetic/contracts` (plan/33 TX-T3). */
export { GENERAL_GOODS_TAX_CODE, SHIPPING_TAX_CODE } from '@shopnetic/contracts';
