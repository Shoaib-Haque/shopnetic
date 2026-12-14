import type { NextRequest } from 'next/server';
import { proxyWalletRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/47 RT4: wallet balance and the latest cash-out. */
export async function GET(req: NextRequest) {
  return proxyWalletRequest('', req, { method: 'GET' });
}
