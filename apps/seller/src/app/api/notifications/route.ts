import type { NextRequest } from 'next/server';
import { callApiRoot } from '@/features/seller-api/bridge';
import { proxyWithBearer } from '@/features/seller-api/proxy-with-bearer';

export async function GET(req: NextRequest) {
  const search = req.nextUrl.search;
  return proxyWithBearer((accessToken) =>
    callApiRoot(`/notifications/v1${search}`, { method: 'GET', accessToken }),
  );
}
