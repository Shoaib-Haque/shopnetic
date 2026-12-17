import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../../messages/en/common.json';
import { LabelView } from './label-view';

afterEach(cleanup);

it('shows the code as text and QR, and prints', async () => {
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <LabelView
        shopName="Apex"
        order={{
          orderNumber: 'SN-1',
          buyerName: 'Jane Buyer',
          buyerCity: 'San Francisco',
          boxes: [],
        }}
        labels={[{ key: 'a', parcelCode: 'P-7F3K2', itemCount: 2, boxNo: null }]}
      />
    </NextIntlClientProvider>,
  );
  expect(await screen.findByAltText('QR code of P-7F3K2')).toBeInTheDocument();
  expect(screen.getByText('P-7F3K2')).toBeInTheDocument();
  expect(screen.getByText('To: Jane Buyer, San Francisco')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Print' }));
  expect(print).toHaveBeenCalledOnce();
});
