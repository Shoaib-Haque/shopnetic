import { NextResponse, type NextRequest } from 'next/server';
import { buyerDeletionRequestSchema } from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';
import { clearAllAuthCookies } from '@/features/auth/session-cookie';
import { proxyBuyerApiRequest } from '@/features/checkout/checkout-api-bridge';

/**
 * plan/43 BM3b: "Delete my account". The API ends every session, so on success this device's
 * cookies go too.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const parsed = buyerDeletionRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', status: 422 } }, { status: 422 });
  }
  const res = await proxyBuyerApiRequest(`${serverEnv.API_BASE_URL}/identity/v1/me/deletion`, req, {
    method: 'POST',
    body: parsed.data,
  });
  if (res.status === 200) clearAllAuthCookies(res);
  return res;
}
