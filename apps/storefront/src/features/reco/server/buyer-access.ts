import 'server-only';
import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';
import { refreshBuyerTokens } from '@/features/auth/api-bridge';
import {
  ACCESS_COOKIE,
  SESSION_COOKIE,
  setAccessCookie,
  setSessionCookie,
} from '@/features/auth/session-cookie';

export interface BuyerAccess {
  accessToken: string | null;
  /** Puts the refreshed cookies on the answer (nothing to do when no refresh happened). */
  apply(res: NextResponse): void;
}

/**
 * plan/52 RC-T75: the buyer's access token for a reco BFF route. The access cookie lives 15
 * minutes; once it is gone a signed-in buyer would silently count as a guest (no Recently viewed,
 * "varies" delivery). Like the cart routes, a missing access cookie with a refresh cookie is
 * refreshed once here; the API's rotation grace window makes two refreshes at once safe.
 */
export async function buyerAccess(): Promise<BuyerAccess> {
  const jar = await cookies();
  const access = jar.get(ACCESS_COOKIE)?.value;
  if (access) return { accessToken: access, apply: () => {} };
  const refresh = jar.get(SESSION_COOKIE)?.value;
  if (!refresh) return { accessToken: null, apply: () => {} };
  const refreshed = await refreshBuyerTokens(refresh).catch(() => null);
  if (!refreshed) return { accessToken: null, apply: () => {} };
  return {
    accessToken: refreshed.accessToken,
    apply: (res) => {
      setAccessCookie(res, refreshed.accessToken, refreshed.expiresIn);
      setSessionCookie(res, refreshed.refreshToken);
    },
  };
}
