import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import ordersMessages from '../../../../messages/en/orders.json';
import { OrderConfirmationView } from './order-confirmation-view';

vi.mock('@/features/reco/components/client-reco-rails', () => ({ ClientRecoRails: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([404, 500])(
  'never says "thank you" when the order answers %i (plan/54 L20)',
  async (status) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status })),
    );
    render(
      <NextIntlClientProvider locale="en" messages={ordersMessages}>
        <OrderConfirmationView locale="en" orderNumber="SN-1" aisles />
      </NextIntlClientProvider>,
    );
    expect(await screen.findAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByText(/thank you/i)).toBeNull();
  },
);
