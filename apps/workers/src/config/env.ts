import { carrierConfigFromEnv } from '@shopnetic/payments';
import { z } from 'zod';
import { MEDIA_REKOGNITION_MIN_CONFIDENCE } from '@shopnetic/contracts';

/**
 * Workers process environment, parsed once at boot — same discipline as
 * `apps/api/src/config/env.ts` (`plan/CODING-RULES.md` section B4). Only the
 * variables this process actually needs; not the full API env.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  // Same Redis apps/api's queues talk to — this process is the consumer side
  // (plan/31-background-jobs-and-queues.md section 3).
  REDIS_URL: z.string().url().startsWith('redis').default('redis://localhost:6380'),

  // Outbound email (Mailpit locally) — same values as apps/api's .env.
  SMTP_URL: z.string().startsWith('smtp').default('smtp://localhost:1025'),
  MAIL_FROM: z.string().default('Shopnetic <no-reply@shopnetic.local>'),

  // Where the links in order emails point; same values as apps/api for the first three.
  APP_WEB_URL: z.string().url().default('http://localhost:3000'),
  ADMIN_WEB_URL: z.string().url().default('http://localhost:3002'),
  ADMIN_BASE_PATH: z.string().default('x7f2k9t3m1qp'),
  SELLER_WEB_URL: z.string().url().default('http://localhost:3001'),

  // Database connection for worker jobs (e.g. media cleanup)
  DATABASE_URL: z.string().default('postgresql://shopnetic:shopnetic@localhost:5433/shopnetic'),

  // Storage settings for media cleanup sweeps
  STORAGE_PROVIDER: z.enum(['s3', 'local']).default('local'),
  STORAGE_BUCKET: z.string().default('media'),
  STORAGE_REGION: z.string().default('us-east-1'),
  STORAGE_ENDPOINT: z.string().optional(),
  STORAGE_ACCESS_KEY_ID: z.string().optional(),
  STORAGE_SECRET_ACCESS_KEY: z.string().optional(),
  STORAGE_FORCE_PATH_STYLE: z
    .preprocess((v) => v === 'true' || v === true, z.boolean())
    .default(true),
  STORAGE_PUBLIC_BASE_URL: z.string().default('http://localhost:4000/uploads'),
  STORAGE_LOCAL_DIR: z.string().optional(),

  // AWS Rekognition Content Moderation
  REKOGNITION_ENABLED: z.preprocess((v) => v === 'true' || v === true, z.boolean()).default(false),
  REKOGNITION_REGION: z.string().default('us-east-1'),
  REKOGNITION_MIN_CONFIDENCE: z
    .preprocess((v) => (v ? Number(v) : MEDIA_REKOGNITION_MIN_CONFIDENCE), z.number())
    .default(MEDIA_REKOGNITION_MIN_CONFIDENCE),
  REKOGNITION_ACCESS_KEY_ID: z.string().optional(),
  REKOGNITION_SECRET_ACCESS_KEY: z.string().optional(),

  // Outbox Relay settings (plan/31 section 4)
  OUTBOX_RELAY_ENABLED: z.preprocess((v) => v === 'true' || v === true, z.boolean()).default(true),
  OUTBOX_RELAY_POLL_INTERVAL_MS: z
    .preprocess((v) => (v ? Number(v) : 1000), z.number())
    .default(1000),
  OUTBOX_RELAY_BATCH_SIZE: z.preprocess((v) => (v ? Number(v) : 50), z.number()).default(50),
  OUTBOX_START_AT: z.string().optional(),
  ORDER_DEADLINE_START_AT: z.string().optional(),

  // Virus scanner for digital files (plan/51 DG-P6): a ClamAV daemon on our own server. Unset =
  // files stay "Being checked". clamd's StreamMaxLength must be at least 500M.
  CLAMD_HOST: z.string().min(1).optional(),
  CLAMD_PORT: z
    .preprocess((v) => (v ? Number(v) : 3310), z.number().int().positive())
    .default(3310),
  CLAMD_TIMEOUT_MS: z
    .preprocess((v) => (v ? Number(v) : 300_000), z.number().int().positive())
    .default(300_000),

  // Background removal of product photos (plan/54 SR9): where the BiRefNet model file is. Unset =
  // off, photos stay as uploaded. Needs about 10 GB of free memory while it works.
  BACKGROUND_MODEL_PATH: z.string().min(1).optional(),
  BACKGROUND_MODEL_THREADS: z
    .preprocess((v) => (v ? Number(v) : 4), z.number().int().positive())
    .default(4),

  // Payment provider of the settle sweeper; same value as apps/api (plan/42 section 5).
  PAYMENT_PROVIDER: z.enum(['fake', 'stripe']).default('fake'),
  STRIPE_SECRET_KEY: z.string().optional(),

  // Sale Window Freshness Sweeper (plan/31, plan/11)
  SALE_WINDOW_SWEEP_MS: z.preprocess((v) => (v ? Number(v) : 300_000), z.number()).default(300_000),
  SALE_WINDOW_LOOKBACK_HOURS: z.preprocess((v) => (v ? Number(v) : 24), z.number()).default(24),
  SALE_WINDOW_OVERLAP_MS: z.preprocess((v) => (v ? Number(v) : 60_000), z.number()).default(60_000),

  // Web Push (VAPID)
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:no-reply@shopnetic.local'),

  // Platform legal block printed on invoices and credit notes (plan/46 INV-T6).
  // Required in production; dev defaults are allowed locally.
  PLATFORM_LEGAL_NAME: z.string().trim().min(1).default('Shopnetic Marketplace Inc.'),
  PLATFORM_LEGAL_ADDRESS: z
    .string()
    .trim()
    .min(1)
    .default('1200 Market St, Suite 400, Wilmington, DE 19801, US'),
  RETURN_WINDOW_DAYS: z.coerce.number().int().min(1).max(365).default(14),
});

export type WorkersEnv = z.infer<typeof envSchema>;

export function loadWorkersEnv(source: NodeJS.ProcessEnv = process.env): WorkersEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid workers environment:\n${issues}`);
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
  // plan/50 SH-T32: a bad carrier setup stops the boot (no live Shippo key, no fake in production).
  carrierConfigFromEnv(source);
  if (parsed.data.PAYMENT_PROVIDER === 'stripe' && !parsed.data.STRIPE_SECRET_KEY) {
    throw new Error('STRIPE_SECRET_KEY is required when PAYMENT_PROVIDER=stripe');
  }
  if (parsed.data.NODE_ENV === 'production') {
    if (!source['PLATFORM_LEGAL_NAME']?.trim() || !source['PLATFORM_LEGAL_ADDRESS']?.trim()) {
      throw new Error('PLATFORM_LEGAL_NAME and PLATFORM_LEGAL_ADDRESS are required in production');
    }
  }
  return parsed.data;
}
