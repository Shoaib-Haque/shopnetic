import type { NextRequest } from 'next/server';
import { proxyWalletRequest } from '@/features/checkout/checkout-api-bridge';

/** plan/47 RT4: wallet entries, newest first. */
export async function GET(req: NextRequest) {
  return proxyWalletRequest(`/entries${req.nextUrl.search}`, req, { method: 'GET' });
}
