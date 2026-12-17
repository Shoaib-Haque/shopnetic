import { proxyBinaryWithBearer } from '@/features/seller-api/proxy-with-bearer';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  // Only the box id goes on; the API checks it.
  const boxId = new URL(req.url).searchParams.get('boxId');
  const query = boxId === null ? '' : `?boxId=${encodeURIComponent(boxId)}`;
  return proxyBinaryWithBearer(`/seller/v1/orders/${encodeURIComponent(id)}/packing-slip${query}`);
}
