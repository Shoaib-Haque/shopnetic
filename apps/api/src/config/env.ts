import { carrierConfigFromEnv } from '@shopnetic/payments';
import { z } from 'zod';
import { MEDIA_REKOGNITION_MIN_CONFIDENCE, PLATFORM_LINE_QTY_CAP } from '@shopnetic/contracts';

/**
 * API process environment, parsed once at boot (plan/CODING-RULES.md section B4).
 * A missing/invalid var fails startup loudly instead of surfacing later.
 */
const pemKey = z
  .string()
  .min(1)
  .transform((s) => s.replace(/\\n/g, '\n'));

const envSchema = z.object({
  // No default: every DEV_* safeguard below hinges on this being set correctly
  // (section R4). Defaulting to 'development' would fail *open* — a deployment
  // that forgets to set NODE_ENV would silently get the permissive posture
  // instead of the boot loudly failing.
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: z.coerce.number().int().positive().max(65535).default(4000),
  APP_VERSION: z.string().default('0.0.0'),

  DATABASE_URL: z.string().url().startsWith('postgres'),
  REDIS_URL: z.string().url().startsWith('redis').default('redis://localhost:6380'),

  // Access-token signing (RS256). Omit both in dev for an ephemeral keypair.
  JWT_ISSUER: z.string().url().default('https://shopnetic.local'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().max(3600).default(900),
  JWT_PRIVATE_KEY: pemKey.optional(),
  JWT_PUBLIC_KEY: pemKey.optional(),

  // Refresh sessions + email verification.
  AUTH_REFRESH_TTL_DAYS: z.coerce.number().int().positive().max(400).default(30),
  AUTH_STAFF_REFRESH_TTL_HOURS: z.coerce.number().int().positive().max(72).default(8),
  REFRESH_ROTATION_GRACE_SECONDS: z.coerce.number().int().min(0).max(300).default(15),
  VERIFICATION_TTL_HOURS: z.coerce.number().int().positive().max(168).default(24),
  /** Short on purpose — a live reset link is a bigger risk than an
   * email-verify link, which only confirms address ownership. */
  PASSWORD_RESET_TTL_HOURS: z.coerce.number().int().positive().max(24).default(1),

  // Staff TOTP: AES-256-GCM key for the stored seed (32 bytes, base64). Dev may omit.
  TOTP_ENC_KEY: z.string().optional(),
  TOTP_ISSUER: z.string().default('Shopnetic'),
  // Accept a code from ±N 30s steps (clock skew tolerance). 1 = RFC default.
  TOTP_WINDOW_STEPS: z.coerce.number().int().min(0).max(20).default(1),

  // Where email links point.
  APP_WEB_URL: z.string().url().default('http://localhost:3000'),
  ADMIN_WEB_URL: z.string().url().default('http://localhost:3002'),
  SELLER_APP_URL: z.string().url().optional(),
  ADMIN_BASE_PATH: z.string().default('x7f2k9t3m1qp'),
  // CORS Allowed Origins (comma-separated, in addition to APP_WEB_URL and ADMIN_WEB_URL)
  CORS_ALLOWED_ORIGINS: z.string().default(''),
  // DEV ONLY — allow private RFC-1918 LAN origins (192.168.x.x, 10.x.x.x) for storage upload. Off by default.
  CORS_ALLOW_LAN_IN_DEV: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((v) => v === 'true' || v === '1'),

  // Background removal of main product photos (plan/54 SR9). Only with BACKGROUND_MODEL_PATH set in
  // apps/workers; same value in apps/seller.
  PHOTO_BACKGROUND_REMOVAL: z.enum(['true', 'false']).optional(),

  // Have I Been Pwned k-anonymity check on new passwords.
  PASSWORD_BREACH_CHECK: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((v) => v === 'true' || v === '1'),

  // DEV ONLY: skip TOTP for staff login and skip the email-verified gate for
  // buyer login. Never active in `test` (CI always runs the real flow); a boot
  // check rejects it in `production`. Password, tokens and RBAC are unchanged.
  DEV_AUTH_RELAXED: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  // DEV ONLY — turn off every `@RateLimit` guard so local testing isn't throttled.
  DEV_RATE_LIMIT_DISABLED: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  // DEV ONLY — artificially delay responses to eyeball loading states under
  // realistic latency. 0 = off. A per-request `x-debug-delay` header can
  // override this, but only ever in `development` (see main.ts). Never
  // active in `test`; a boot check rejects it in `production`.
  DEV_RESPONSE_DELAY_MS: z.coerce.number().int().min(0).max(60_000).default(0),
  // DEV ONLY — comma-separated path prefixes DEV_RESPONSE_DELAY_MS (and the
  // header override) apply to, e.g. "/admin/v1/categories". Empty = every request.
  DEV_RESPONSE_DELAY_ROUTES: z.string().default(''),
  // DEV ONLY — return a synthetic error for matching requests instead of
  // handling them, to check every frontend error state. 0 = off. A per-request
  // `x-debug-fault: <status>` header overrides this (`off` forces a real
  // response). Never active in `test`; a boot check rejects it in `production`.
  DEV_FAULT_STATUS: z.coerce.number().int().min(0).max(599).default(0),
  // DEV ONLY — comma-separated path prefixes DEV_FAULT_STATUS (and the header
  // override) apply to, e.g. "/admin/v1/categories". Empty = every request.
  DEV_FAULT_ROUTES: z.string().default(''),
  // DEV ONLY — the injected body shape: a normal RFC-9457 error envelope,
  // broken JSON, or an empty body (exercises the client's non-JSON path).
  DEV_FAULT_BODY: z.enum(['envelope', 'malformed', 'empty']).default('envelope'),

  // Media Object Storage (S3 / MinIO / Local dev disk)
  STORAGE_PROVIDER: z.enum(['s3', 'local']).default('local'),
  STORAGE_BUCKET: z.string().default('media'),
  STORAGE_REGION: z.string().default('us-east-1'),
  STORAGE_ENDPOINT: z.string().optional(),
  STORAGE_ACCESS_KEY_ID: z.string().optional(),
  STORAGE_SECRET_ACCESS_KEY: z.string().optional(),
  STORAGE_UPLOAD_BASE_URL: z.string().url().default('http://localhost:4000'),
  STORAGE_PUBLIC_BASE_URL: z.string().default('http://localhost:4000/uploads'),
  STORAGE_HMAC_SECRET: z.string().min(16).optional(),
  STORAGE_FORCE_PATH_STYLE: z
    .enum(['true', 'false', '1', '0'])
    .default('true')
    .transform((v) => v === 'true' || v === '1'),

  // AWS Rekognition Content Moderation
  REKOGNITION_ENABLED: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  REKOGNITION_REGION: z.string().default('us-east-1'),
  REKOGNITION_MIN_CONFIDENCE: z
    .string()
    .default(String(MEDIA_REKOGNITION_MIN_CONFIDENCE))
    .transform((v) => Number(v) || MEDIA_REKOGNITION_MIN_CONFIDENCE),
  REKOGNITION_ACCESS_KEY_ID: z.string().optional(),
  REKOGNITION_SECRET_ACCESS_KEY: z.string().optional(),

  // Search Engine (Meilisearch)
  MEILISEARCH_HOST: z.string().default('http://localhost:7700'),
  MEILISEARCH_API_KEY: z.string().default('shopnetic_master_key_dev'),
  MEILISEARCH_INDEX_PRODUCTS: z.string().default('products'),

  // Cart configuration
  CART_LINE_QTY_CAP: z.coerce
    .number()
    .int()
    .min(1)
    .max(PLATFORM_LINE_QTY_CAP)
    .default(PLATFORM_LINE_QTY_CAP),

  // Checkout, Payments & Tax Engine (Phase 14)
  PAYMENT_PROVIDER: z.enum(['fake', 'stripe']).default('fake'),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_CONNECT_WEBHOOK_SECRET: z.string().optional(),
  TAX_PROVIDER: z.enum(['fake', 'stripe_tax']).default('fake'),
  TAX_FAKE_RATE_BPS: z.coerce.number().int().min(0).max(10000).default(825),
  CHECKOUT_HOLD_TTL_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
  /** Cash on delivery limit per order in cents; empty = no limit (plan/42 OL-D23). */
  COD_MAX_ORDER_MINOR: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1).optional(),
  ),
  COMMISSION_DEFAULT_BPS: z.coerce.number().int().min(0).max(10000).default(1000),
  /** Return window in days from delivery (plan/47 RT-D1, default 14). */
  RETURN_WINDOW_DAYS: z.coerce.number().int().min(1).max(365).optional(),

  // Carrier labels (plan/50 SH-T32): none (default) / fake / shippo. Checked at boot below.
  CARRIER_PROVIDER: z.string().optional(),
  SHIPPO_API_KEY: z.string().optional(),
  CARRIER_SENDER_EMAIL: z.string().optional(),
  CARRIER_SENDER_PHONE: z.string().optional(),
  CARRIER_WEBHOOK_TOKEN: z.string().optional(),
  CARRIER_WEBHOOK_HMAC_SECRET: z.string().optional(),

  // Web Push (VAPID public key only — private key lives in apps/workers)
  VAPID_PUBLIC_KEY: z.string().optional(),
});

export type ApiEnv = z.infer<typeof envSchema>;

export const API_ENV = Symbol('API_ENV');

/** The carrier switch of plan/50 SH-T32, for `carrierConfigFromEnv`. */
export function carrierEnvOf(env: ApiEnv): Record<string, string | undefined> {
  return {
    NODE_ENV: env.NODE_ENV,
    CARRIER_PROVIDER: env.CARRIER_PROVIDER,
    SHIPPO_API_KEY: env.SHIPPO_API_KEY,
    CARRIER_SENDER_EMAIL: env.CARRIER_SENDER_EMAIL,
    CARRIER_SENDER_PHONE: env.CARRIER_SENDER_PHONE,
    CARRIER_WEBHOOK_TOKEN: env.CARRIER_WEBHOOK_TOKEN,
    CARRIER_WEBHOOK_HMAC_SECRET: env.CARRIER_WEBHOOK_HMAC_SECRET,
  };
}

export function loadApiEnv(source: NodeJS.ProcessEnv = process.env): ApiEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid API environment:\n${issues}`);
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.DEV_AUTH_RELAXED) {
    throw new Error('DEV_AUTH_RELAXED must not be set in production');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.DEV_RATE_LIMIT_DISABLED) {
    throw new Error('DEV_RATE_LIMIT_DISABLED must not be set in production');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.DEV_RESPONSE_DELAY_MS > 0) {
    throw new Error('DEV_RESPONSE_DELAY_MS must not be set in production');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.DEV_FAULT_STATUS > 0) {
    throw new Error('DEV_FAULT_STATUS must not be set in production');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.CORS_ALLOW_LAN_IN_DEV) {
    throw new Error('CORS_ALLOW_LAN_IN_DEV must not be set in production');
  }
  if (
    parsed.data.NODE_ENV === 'production' &&
    parsed.data.STORAGE_PROVIDER === 'local' &&
    !parsed.data.STORAGE_HMAC_SECRET
  ) {
    throw new Error('STORAGE_HMAC_SECRET must be configured in production for local storage');
  }
  // plan/50 SH-T32: a wrong carrier setup (live key, fake in production) stops the boot.
  carrierConfigFromEnv(carrierEnvOf(parsed.data));
  if (parsed.data.NODE_ENV === 'production' && parsed.data.PAYMENT_PROVIDER === 'fake') {
    throw new Error('PAYMENT_PROVIDER=fake must not be used in production');
  }
  if (parsed.data.STRIPE_SECRET_KEY) {
    const k = parsed.data.STRIPE_SECRET_KEY.trim();
    if (k.startsWith('sk_live_') || k.startsWith('rk_live_')) {
      throw new Error('Live Stripe keys (sk_live_/rk_live_) are not allowed in this phase');
    }
    if (!k.startsWith('sk_test_') && !k.startsWith('rk_test_')) {
      throw new Error('STRIPE_SECRET_KEY must be a test-mode key (sk_test_ or rk_test_)');
    }
  }
  if (parsed.data.PAYMENT_PROVIDER === 'stripe' && !parsed.data.STRIPE_SECRET_KEY) {
    throw new Error('STRIPE_SECRET_KEY is required when PAYMENT_PROVIDER=stripe');
  }
  // plan/33 TX-D3: never a guessed tax; Stripe Tax needs the key from the start.
  if (parsed.data.TAX_PROVIDER === 'stripe_tax' && !parsed.data.STRIPE_SECRET_KEY) {
    throw new Error('STRIPE_SECRET_KEY is required when TAX_PROVIDER=stripe_tax');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.TAX_PROVIDER === 'fake') {
    throw new Error('TAX_PROVIDER=fake must not be used in production');
  }
  if (parsed.data.STRIPE_WEBHOOK_SECRET) {
    if (!parsed.data.STRIPE_WEBHOOK_SECRET.trim().startsWith('whsec_')) {
      throw new Error('STRIPE_WEBHOOK_SECRET must start with whsec_');
    }
  }
  if (parsed.data.STRIPE_CONNECT_WEBHOOK_SECRET) {
    if (!parsed.data.STRIPE_CONNECT_WEBHOOK_SECRET.trim().startsWith('whsec_')) {
      throw new Error('STRIPE_CONNECT_WEBHOOK_SECRET must start with whsec_');
    }
  }
  if (parsed.data.PAYMENT_PROVIDER === 'stripe') {
    if (!parsed.data.STRIPE_WEBHOOK_SECRET) {
      throw new Error('STRIPE_WEBHOOK_SECRET is required when PAYMENT_PROVIDER=stripe');
    }
    if (!parsed.data.STRIPE_CONNECT_WEBHOOK_SECRET) {
      throw new Error('STRIPE_CONNECT_WEBHOOK_SECRET is required when PAYMENT_PROVIDER=stripe');
    }
  }
  return parsed.data;
}

/** True only in `development` with the flag on — MFA / email-verify gates skipped. */
export function authRelaxed(env: Pick<ApiEnv, 'NODE_ENV' | 'DEV_AUTH_RELAXED'>): boolean {
  return env.NODE_ENV === 'development' && env.DEV_AUTH_RELAXED;
}

/** True only in `development` with the flag on — every `@RateLimit` guard is skipped. */
export function rateLimitDisabled(
  env: Pick<ApiEnv, 'NODE_ENV' | 'DEV_RATE_LIMIT_DISABLED'>,
): boolean {
  return env.NODE_ENV === 'development' && env.DEV_RATE_LIMIT_DISABLED;
}

/** True only in `development` with a positive default delay configured. */
export function responseDelayActive(
  env: Pick<ApiEnv, 'NODE_ENV' | 'DEV_RESPONSE_DELAY_MS'>,
): boolean {
  return env.NODE_ENV === 'development' && env.DEV_RESPONSE_DELAY_MS > 0;
}

/** True only in `development` with a default fault status configured. */
export function faultInjectActive(env: Pick<ApiEnv, 'NODE_ENV' | 'DEV_FAULT_STATUS'>): boolean {
  return env.NODE_ENV === 'development' && env.DEV_FAULT_STATUS > 0;
}
