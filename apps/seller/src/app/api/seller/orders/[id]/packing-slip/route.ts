import { proxyBinaryWithBearer } from '@/features/seller-api/proxy-with-bearer';

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return proxyBinaryWithBearer(`/seller/v1/orders/${encodeURIComponent(id)}/packing-slip`);
}
