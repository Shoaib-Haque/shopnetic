import 'server-only';
import { cookies } from 'next/headers';
import { isProd, serverEnv } from '@/config/server-env';

export const REDESIGN_COOKIE = 'sn_redesign';

/**
 * Resolves whether the "aisles" storefront redesign is active for this request
 * (plan/54 SR-P8).
 * - Controlled globally by `STOREFRONT_REDESIGN=true|false`.
 * - In non-production environments, the `sn_redesign=1|0` cookie overrides the
 *   env var so developers and reviewers can compare old and new side by side.
 */
export async function isAislesEnabled(): Promise<boolean> {
  if (!isProd) {
    try {
      const store = await cookies();
      const val = store.get(REDESIGN_COOKIE)?.value;
      if (val === '1' || val === 'true') return true;
      if (val === '0' || val === 'false') return false;
    } catch {
      // Static generation context where cookies() isn't available
    }
  }
  return serverEnv.STOREFRONT_REDESIGN === 'true';
}
