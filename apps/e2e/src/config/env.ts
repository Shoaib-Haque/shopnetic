/**
 * Strict runtime reader for E2E environment variables.
 * Passwords and secrets MUST come strictly from `process.env.E2E_*` — never hard-coded.
 */

export interface E2eEnv {
  readonly locale: string;
  readonly storefrontUrl: string;
  readonly sellerUrl: string;
  readonly adminUrl: string;
  readonly adminBasePath: string;
  readonly productSlug: string;
  readonly buyerEmail: string | null;
  readonly buyerPassword: string | null;
  readonly sellerEmail: string | null;
  readonly sellerPassword: string | null;
  readonly sellerName: string | null;
  readonly sellerOfferSearch: string | null;
  readonly stockTargetOnHand: number | null;
  readonly stockRestoreOnHand: number | null;
  readonly staffEmail: string | null;
  readonly staffPassword: string | null;
  readonly staffTotpCode: string | null;
  readonly staffTotpSecret: string | null;
  readonly proposalTitle: string | null;
  readonly lockoutEmail: string | null;
  readonly lockoutWrongPassword: string | null;
  readonly stripeTestKey: string | null;
  readonly stripeTestCardNumber: string | null;
  readonly stripeTestCardExpiry: string | null;
  readonly stripeTestCardCvc: string | null;
  readonly stripeTestCardPostal: string | null;
}

function readOptional(name: string): string | null {
  const raw = process.env[name];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readNonNegativeInt(name: string): number | null {
  const raw = readOptional(name);
  if (raw === null) return null;
  if (!/^\d+$/.test(raw)) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function loadE2eEnv(): E2eEnv {
  return {
    locale: readOptional('E2E_LOCALE') ?? 'en',
    storefrontUrl: stripTrailingSlash(
      readOptional('E2E_STOREFRONT_URL') ?? 'http://localhost:3000',
    ),
    sellerUrl: stripTrailingSlash(readOptional('E2E_SELLER_URL') ?? 'http://localhost:3001'),
    adminUrl: stripTrailingSlash(readOptional('E2E_ADMIN_URL') ?? 'http://localhost:3002'),
    adminBasePath: (readOptional('E2E_ADMIN_BASE_PATH') ?? 'x7f2k9t3m1qp').replace(
      /^\/+|\/+$/g,
      '',
    ),
    productSlug: readOptional('E2E_PRODUCT_SLUG') ?? 'classic-cotton-tee',
    buyerEmail: readOptional('E2E_BUYER_EMAIL'),
    buyerPassword: readOptional('E2E_BUYER_PASSWORD'),
    sellerEmail: readOptional('E2E_SELLER_EMAIL'),
    sellerPassword: readOptional('E2E_SELLER_PASSWORD'),
    sellerName: readOptional('E2E_SELLER_NAME'),
    sellerOfferSearch: readOptional('E2E_SELLER_OFFER_SEARCH'),
    stockTargetOnHand: readNonNegativeInt('E2E_STOCK_TARGET_ON_HAND'),
    stockRestoreOnHand: readNonNegativeInt('E2E_STOCK_RESTORE_ON_HAND'),
    staffEmail: readOptional('E2E_STAFF_EMAIL'),
    staffPassword: readOptional('E2E_STAFF_PASSWORD'),
    staffTotpCode: readOptional('E2E_STAFF_TOTP_CODE'),
    staffTotpSecret: readOptional('E2E_STAFF_TOTP_SECRET'),
    proposalTitle: readOptional('E2E_PROPOSAL_TITLE'),
    lockoutEmail: readOptional('E2E_LOCKOUT_EMAIL'),
    lockoutWrongPassword: readOptional('E2E_LOCKOUT_WRONG_PASSWORD'),
    stripeTestKey: readOptional('E2E_STRIPE_TEST_KEY'),
    stripeTestCardNumber: readOptional('E2E_STRIPE_TEST_CARD_NUMBER'),
    stripeTestCardExpiry: readOptional('E2E_STRIPE_TEST_CARD_EXPIRY'),
    stripeTestCardCvc: readOptional('E2E_STRIPE_TEST_CARD_CVC'),
    stripeTestCardPostal: readOptional('E2E_STRIPE_TEST_CARD_POSTAL'),
  };
}

export function requireEnvValue(value: string | null, name: string): string {
  if (value === null) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function hasPair(a: string | null, b: string | null): boolean {
  return a !== null && b !== null;
}
