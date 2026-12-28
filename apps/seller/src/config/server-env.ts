import 'server-only';
import { z } from 'zod';

const schema = z.object({
  API_BASE_URL: z.string().url().default('http://localhost:4000'),
  REALTIME_URL: z.string().url().default('http://localhost:4001'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  NEXT_PUBLIC_SITE_URL: z.string().url().default('http://localhost:3001'),
  /** Same value as in the storefront: sellers see their tile in the new design (plan/54 SR-P12). */
  STOREFRONT_REDESIGN: z.enum(['true', 'false']).default('false'),
  /** Same value as in apps/api: the background of a main photo is removed (plan/54 SR9). */
  PHOTO_BACKGROUND_REMOVAL: z.enum(['true', 'false']).default('false'),
  /** The buyer site, where an invited person creates their account (plan/53 SD6). */
  STOREFRONT_URL: z.string().url().default('http://localhost:3000'),
});

export const serverEnv = schema.parse(process.env);
export const isProd = serverEnv.NODE_ENV === 'production';
