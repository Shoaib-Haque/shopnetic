import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { sellerCheckoutGroupSchema } from '@shopnetic/contracts';
import messages from '../../../../messages/en/checkout.json';
import { DeliveryTime } from './delivery-time';

afterEach(cleanup);

const show = (boxCount: number, isCod = false, way = 'own_staff'): string => {
  const group = sellerCheckoutGroupSchema.parse({
    sellerId: '00000000-0000-4000-8000-000000000001',
    sellerName: 'Apex',
    itemsSubtotalMinor: 1000,
    shippingMinor: 500,
    taxMinor: 0,
    totalMinor: 1500,
    handlingDays: 2,
    shippingDiscountMinor: 0,
    boxCount,
    way,
    lines: [],
  });
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <p>
        <DeliveryTime group={group} locale="en" isCod={isCod} />
      </p>
    </NextIntlClientProvider>,
  );
  return container.textContent ?? '';
};

it('says how many boxes a card order comes in, and nothing for one box or cash', () => {
  expect(show(2)).toContain('Arrives in 2 boxes');
  expect(show(1)).not.toContain('boxes');
  expect(show(2, true)).not.toContain('boxes');
});

it('says "Delivered by carrier" only for a carrier zone (plan/50 SH4b)', () => {
  expect(show(1, false, 'carrier')).toContain('Delivered by carrier');
  expect(show(1)).not.toContain('carrier');
});
