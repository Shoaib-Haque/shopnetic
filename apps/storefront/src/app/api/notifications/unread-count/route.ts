import type { NextRequest } from 'next/server';
import { proxyNotificationsRequest } from '@/features/checkout/checkout-api-bridge';

export async function GET(req: NextRequest) {
  return proxyNotificationsRequest('/unread-count', req, { method: 'GET' });
}
