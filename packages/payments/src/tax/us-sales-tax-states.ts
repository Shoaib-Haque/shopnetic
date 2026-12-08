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

/** Stripe's tax code for general tangible goods: the default when nothing is set (plan/33 TX-T3). */
export const GENERAL_GOODS_TAX_CODE = 'txcd_99999999';
