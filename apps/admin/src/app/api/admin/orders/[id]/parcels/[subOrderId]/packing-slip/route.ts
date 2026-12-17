import { extractForwardHeaders } from '@/features/admin-api/bridge';
import { proxyBinaryWithBearer } from '@/features/admin-api/proxy-with-bearer';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string; subOrderId: string }> },
) {
  const { id, subOrderId } = await context.params;
  // Only the box id goes on; the API checks it.
  const boxId = new URL(req.url).searchParams.get('boxId');
  const query = boxId === null ? '' : `?boxId=${encodeURIComponent(boxId)}`;
  return proxyBinaryWithBearer(
    `/admin/v1/orders/${encodeURIComponent(id)}/parcels/${encodeURIComponent(subOrderId)}/packing-slip${query}`,
    extractForwardHeaders(req.headers),
  );
}
