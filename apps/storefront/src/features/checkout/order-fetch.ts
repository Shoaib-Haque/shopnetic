import 'server-only';
import { cookies } from 'next/headers';
import { serverEnv } from '@/config/server-env';
import { orderDetailViewSchema, type OrderDetailView } from '@shopnetic/contracts';
import { callAuthApi, refreshBuyerTokens } from '@/features/auth/api-bridge';
import { ACCESS_COOKIE, SESSION_COOKIE } from '@/features/auth/session-cookie';

export async function fetchServerBuyerEmail(): Promise<string | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const result = await callAuthApi('/session', { method: 'GET', refreshToken: token });
  if (result.status !== 200) return null;
  const user = (result.body as { data?: { user?: { email?: string } } } | null)?.data?.user;
  return user?.email ?? null;
}

export async function fetchServerOrder(orderNumber: string): Promise<OrderDetailView | null> {
  const jar = await cookies();
  const access = jar.get(ACCESS_COOKIE)?.value;
  const refresh = jar.get(SESSION_COOKIE)?.value;

  if (!access && !refresh) {
    return null;
  }

  const fetchWithToken = async (token: string) => {
    return fetch(
      `${serverEnv.API_BASE_URL}/orders/v1/me/orders/${encodeURIComponent(orderNumber)}`,
      {
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${token}`,
        },
        cache: 'no-store',
      },
    );
  };

  let res: Response | null = null;
  if (access) {
    res = await fetchWithToken(access);
  }

  if ((!res || res.status === 401) && refresh) {
    const refreshed = await refreshBuyerTokens(refresh);
    if (refreshed) {
      res = await fetchWithToken(refreshed.accessToken);
    }
  }

  if (!res || !res.ok) {
    return null;
  }

  const json = (await res.json().catch(() => null)) as { data?: unknown } | null;
  const parsed = orderDetailViewSchema.safeParse(json?.data);
  return parsed.success ? parsed.data : null;
}
