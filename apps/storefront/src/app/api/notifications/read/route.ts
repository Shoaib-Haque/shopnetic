import type { NextRequest } from 'next/server';
import { proxyNotificationsRequest } from '@/features/checkout/checkout-api-bridge';

export async function POST(req: NextRequest) {
  const body = await req.json();
  return proxyNotificationsRequest('/read', req, { method: 'POST', body });
}
