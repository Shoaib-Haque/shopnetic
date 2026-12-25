import 'server-only';
import { z } from 'zod';

/** Server-only env, parsed once (plan/CODING-RULES.md section B4/section I3). Never import from a client component. */
const schema = z.object({
  API_BASE_URL: z.string().url().default('http://localhost:4000'),
  REALTIME_URL: z.string().url().default('http://localhost:4001'),
  /** Public URL of the seller app — linked from the storefront footer ("Sell on Shopnetic"). */
  SELLER_APP_URL: z.string().url().default('http://localhost:3001'),
  /** Public origin — absolute URLs in JSON-LD, sitemap, robots. */
  NEXT_PUBLIC_SITE_URL: z.string().url().default('http://localhost:3000'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SEARCH_BFF_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  /** Header autocomplete upstream timeout — short, a stale panel is worse than none. */
  SEARCH_SUGGEST_TIMEOUT_MS: z.coerce.number().int().positive().default(1500),
  /** Feature switch for the "aisles" storefront redesign (plan/54 SR-P8). */
  STOREFRONT_REDESIGN: z.enum(['true', 'false']).default('false'),
});

export const serverEnv = schema.parse(process.env);
export const isProd = serverEnv.NODE_ENV === 'production';
