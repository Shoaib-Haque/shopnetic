import { NextResponse } from 'next/server';
import { serverEnv } from '@/config/server-env';
import { proxyBuyerApiRequest } from '@/features/checkout/checkout-api-bridge';
import { clearVisitorCookie } from '@/features/reco/visitor-cookie';

/**
 * plan/52 RC-T14 "Clear my history" (signed-in buyers). On success this browser also drops its
 * cookie, so the next event starts a new, empty visitor.
 */
export async function POST(req: Request): Promise<NextResponse> {
  const res = await proxyBuyerApiRequest(
    `${serverEnv.API_BASE_URL}/reco/v1/me/history/clear`,
    req,
    {
      method: 'POST',
      body: {},
    },
  );
  if (res.ok) clearVisitorCookie(res);
  return res;
}
