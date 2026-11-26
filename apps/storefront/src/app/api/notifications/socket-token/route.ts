import { getBuyerSocketTicket } from '@/features/checkout/checkout-api-bridge';

export async function POST(req: Request) {
  return getBuyerSocketTicket(req);
}
