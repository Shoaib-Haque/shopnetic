import type { NextRequest } from 'next/server';
import { proxyMessagingRequest } from '@/features/checkout/checkout-api-bridge';

export async function GET(req: NextRequest) {
  const qs = req.nextUrl.searchParams.toString();
  return proxyMessagingRequest(`/threads${qs ? `?${qs}` : ''}`, req, { method: 'GET' });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  return proxyMessagingRequest('/threads', req, { method: 'POST', body });
}
