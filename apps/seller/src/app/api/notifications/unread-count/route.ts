import { callApiRoot } from '@/features/seller-api/bridge';
import { proxyWithBearer } from '@/features/seller-api/proxy-with-bearer';

export async function GET() {
  return proxyWithBearer((accessToken) =>
    callApiRoot('/notifications/v1/unread-count?audience=seller', { method: 'GET', accessToken }),
  );
}
