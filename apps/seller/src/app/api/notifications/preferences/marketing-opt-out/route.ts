import type { NextRequest } from 'next/server';
import { callApiRoot } from '@/features/seller-api/bridge';
import { proxyWithBearer } from '@/features/seller-api/proxy-with-bearer';

export async function POST(req: NextRequest) {
  const body = await req.text();
  return proxyWithBearer((accessToken) =>
    callApiRoot('/notifications/v1/preferences/marketing-opt-out', {
      method: 'POST',
      accessToken,
      body,
    }),
  );
}
