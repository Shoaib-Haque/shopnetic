import { getBuyerSocketToken } from '@/features/checkout/checkout-api-bridge';

export async function GET() {
  return getBuyerSocketToken();
}
