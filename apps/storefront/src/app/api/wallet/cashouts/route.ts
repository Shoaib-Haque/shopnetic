import type { NextRequest } from 'next/server';
import { proxyWalletRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/47 RT4 (RT-P4): ask to cash out the wallet. */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  return proxyWalletRequest('/cashouts', req, { method: 'POST', body });
}
