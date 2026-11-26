import type { NextRequest } from 'next/server';
import { callApiRoot } from '@/features/seller-api/bridge';
import { proxyWithBearer } from '@/features/seller-api/proxy-with-bearer';

export async function POST(req: NextRequest) {
  const body = await req.text();
  return proxyWithBearer((accessToken) =>
    callApiRoot('/notifications/v1/read', {
      method: 'POST',
      accessToken,
      body,
      contentType: req.headers.get('content-type') ?? 'application/json',
    }),
  );
}
