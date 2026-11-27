import type { NextRequest } from 'next/server';
import { proxyNotificationsRequest } from '@/features/checkout/checkout-api-bridge';

export async function GET(req: NextRequest) {
  return proxyNotificationsRequest('/preferences?audience=buyer', req, { method: 'GET' });
}

export async function PUT(req: NextRequest) {
  const body: unknown = await req.json().catch(() => null);
  return proxyNotificationsRequest('/preferences?audience=buyer', req, { method: 'PUT', body });
}
