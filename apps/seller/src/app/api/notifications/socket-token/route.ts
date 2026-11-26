import { getSellerSocketTicket } from '@/features/seller-api/proxy-with-bearer';

export async function POST() {
  return getSellerSocketTicket();
}
