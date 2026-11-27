import type { NextRequest } from 'next/server';
import { callApiRoot } from '@/features/seller-api/bridge';
import { proxyWithBearer } from '@/features/seller-api/proxy-with-bearer';

export async function GET() {
  return proxyWithBearer((accessToken) =>
    callApiRoot('/notifications/v1/preferences?audience=seller', { method: 'GET', accessToken }),
  );
}

export async function PUT(req: NextRequest) {
  const body = await req.text();
  return proxyWithBearer((accessToken) =>
    callApiRoot('/notifications/v1/preferences?audience=seller', {
      method: 'PUT',
      accessToken,
      body,
    }),
  );
}
