import type { NextRequest } from 'next/server';
import { callApiRoot } from '@/features/seller-api/bridge';
import { proxyWithBearer } from '@/features/seller-api/proxy-with-bearer';

export async function POST(req: NextRequest) {
  const input: unknown = await req.json().catch(() => null);
  const body = JSON.stringify({
    ...(typeof input === 'object' ? input : {}),
    audience: 'seller',
  });
  return proxyWithBearer((accessToken) =>
    callApiRoot('/notifications/v1/read', {
      method: 'POST',
      accessToken,
      body,
    }),
  );
}
