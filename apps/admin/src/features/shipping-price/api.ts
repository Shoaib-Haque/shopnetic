'use client';

import type { ShippingPriceView, UpdateShippingPriceRequest } from '@shopnetic/contracts';
import { adminApi } from '@/features/admin-api/client';

export async function getShippingPrice(): Promise<ShippingPriceView> {
  return adminApi<ShippingPriceView>('/shipping-price');
}

export async function updateShippingPrice(
  body: UpdateShippingPriceRequest,
): Promise<ShippingPriceView> {
  return adminApi<ShippingPriceView>('/shipping-price', {
    method: 'PUT',
    body,
  });
}
