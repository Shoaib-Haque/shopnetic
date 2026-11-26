import type { NextRequest } from 'next/server';
import { proxyNotificationsRequest } from '@/features/checkout/checkout-api-bridge';

export async function POST(req: NextRequest) {
  const body: unknown = await req.json().catch(() => null);
  return proxyNotificationsRequest('/preferences/marketing-opt-out', req, {
    method: 'POST',
    body,
  });
}
