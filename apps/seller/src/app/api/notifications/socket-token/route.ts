import { getSellerSocketToken } from '@/features/seller-api/proxy-with-bearer';

export async function GET() {
  return getSellerSocketToken();
}
