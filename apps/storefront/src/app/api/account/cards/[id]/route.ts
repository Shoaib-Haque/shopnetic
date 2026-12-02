import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { serverEnv } from '@/config/server-env';
import { proxyBuyerApiRequest } from '@/features/checkout/checkout-api-bridge';

const uuidSchema = z.string().uuid();

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', status: 400 } }, { status: 400 });
  }
  const res = await proxyBuyerApiRequest(
    `${serverEnv.API_BASE_URL}/payments/v1/me/cards/${encodeURIComponent(id)}`,
    req,
    { method: 'DELETE' },
  );
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
