import type { NextRequest } from 'next/server';
import { proxyOrdersRequest } from '@/features/checkout/checkout-api-bridge';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ orderNumber: string; documentId: string }> },
) {
  const { orderNumber, documentId } = await context.params;
  return proxyOrdersRequest(
    `/${encodeURIComponent(orderNumber)}/documents/${encodeURIComponent(documentId)}/download`,
    request,
    { method: 'GET' },
  );
}
