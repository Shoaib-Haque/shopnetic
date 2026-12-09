import { extractForwardHeaders } from '@/features/admin-api/bridge';
import { proxyBinaryWithBearer } from '@/features/admin-api/proxy-with-bearer';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string; subOrderId: string }> },
) {
  const { id, subOrderId } = await context.params;
  return proxyBinaryWithBearer(
    `/admin/v1/orders/${encodeURIComponent(id)}/parcels/${encodeURIComponent(subOrderId)}/packing-slip`,
    extractForwardHeaders(req.headers),
  );
}
