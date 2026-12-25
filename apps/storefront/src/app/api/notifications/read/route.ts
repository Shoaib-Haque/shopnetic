import type { NextRequest } from 'next/server';
import { proxyNotificationsRequest } from '@/features/checkout/checkout-api-bridge';

export async function POST(req: NextRequest) {
  const input: unknown = await req.json().catch(() => null);
  const body = { ...(typeof input === 'object' ? input : {}), audience: 'buyer' };
  return proxyNotificationsRequest('/read', req, { method: 'POST', body });
}
