import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminOrderParcel } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { ParcelTaxBlock } from './parcel-tax-block';

const money = (minor: number) => `$${(minor / 100).toFixed(2)}`;

function parcel(tax: AdminOrderParcel['tax']): AdminOrderParcel {
  return {
    boxes: [],
    id: '00000000-0000-4000-8000-000000000001',
    sellerName: 'Apex',
    status: 'picked_up',
    shipBy: null,
    late: false,
    itemsSubtotalMinor: 1999,
    platformDiscountMinor: 0,
    sellerDiscountMinor: 0,
    platformShippingDiscountMinor: 0,
    sellerShippingDiscountMinor: 0,
    shippingMinor: 499,
    taxMinor: 200,
    totalMinor: 2698,
    commissionMinor: null,
    lines: [
      {
        id: '00000000-0000-4000-8000-000000000002',
        title: 'Laptop',
        qty: 1,
        unitPriceMinor: 1999,
        lineTotalMinor: 1999,
        dealDiscountMinor: 0,
        volumeBps: 0,
        taxCode: 'txcd_99999999',
        taxMinor: 200,
        platformDiscountMinor: 0,
        sellerDiscountMinor: 0,
        campaignPlatformDiscountMinor: 0,
        campaignSellerDiscountMinor: 0,
      },
    ],
    tax,
    parcelCode: null,
    assignedTo: null,
    attempts: [],
    receivedBy: null,
    withoutCodeReason: null,
    flaggedAt: null,
    flagCheckedAt: null,
    payment: 'ok',
    refund: null,
    chargeback: null,
    cancelledBy: null,
    cancelReason: null,
    cancelNote: null,
    canCancel: false,
    canSendBack: false,
    documents: [],
    documentStatus: 'none',
    updatedAt: '2026-12-08T08:00:00.000Z',
  };
}

describe('ParcelTaxBlock (plan/33 TX-T19)', () => {
  afterEach(cleanup);

  it('shows nothing for a parcel taxed at the fake rate', () => {
    renderAdmin(<ParcelTaxBlock parcel={parcel(null)} money={money} />);
    expect(screen.queryByTestId('parcel-tax')).toBeNull();
  });

  it('shows the split, codes, calculation and a not-yet-recorded note', () => {
    renderAdmin(
      <ParcelTaxBlock
        parcel={parcel({
          shippingTaxMinor: 40,
          exempt: false,
          calculationRef: 'taxcalc_1',
          transactions: [],
        })}
        money={money}
      />,
    );
    const block = screen.getByTestId('parcel-tax');
    expect(block.textContent).toContain('Items $1.60 · shipping $0.40');
    expect(block.textContent).toContain('txcd_99999999 · $2.00');
    expect(block.textContent).toContain('taxcalc_1');
    expect(block.textContent).toContain('Not recorded in Stripe yet');
    expect(screen.queryByText('Tax exempt buyer')).toBeNull();
  });

  it('a cancelled parcel says there is nothing to record', () => {
    renderAdmin(
      <ParcelTaxBlock
        parcel={{
          ...parcel({
            shippingTaxMinor: 0,
            exempt: false,
            calculationRef: 'taxcalc_1',
            transactions: [],
          }),
          status: 'cancelled',
        }}
        money={money}
      />,
    );
    const block = screen.getByTestId('parcel-tax');
    expect(block.textContent).toContain('Nothing to record in Stripe');
    expect(block.textContent).not.toContain('Not recorded in Stripe yet');
  });

  it('lists the sale and reversal with copy and Open in Stripe; exempt badge', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderAdmin(
      <ParcelTaxBlock
        parcel={parcel({
          shippingTaxMinor: 40,
          exempt: true,
          calculationRef: 'taxcalc_1',
          transactions: [
            {
              kind: 'sale',
              stripeRef: 'tax_sale1',
              amountTaxMinor: 200,
              createdAt: '2026-12-08T08:00:00.000Z',
              dashboardUrl: 'https://dashboard.stripe.com/test/tax/transactions/tax_sale1',
            },
            {
              kind: 'reversal',
              stripeRef: 'tax_rev1',
              amountTaxMinor: -160,
              createdAt: '2026-12-08T09:00:00.000Z',
              dashboardUrl: 'https://dashboard.stripe.com/test/tax/transactions/tax_rev1',
            },
          ],
        })}
        money={money}
      />,
    );
    expect(screen.getByText('Tax exempt buyer')).toBeTruthy();
    expect(screen.getByText('Recorded in Stripe: $2.00')).toBeTruthy();
    expect(screen.getByText('Reversed in Stripe: $-1.60')).toBeTruthy();
    const links = screen.getAllByRole('link', { name: 'Open in Stripe' });
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://dashboard.stripe.com/test/tax/transactions/tax_sale1',
      'https://dashboard.stripe.com/test/tax/transactions/tax_rev1',
    ]);
    expect(links[0]?.getAttribute('rel')).toBe('noopener noreferrer');
    fireEvent.click(screen.getByRole('button', { name: 'Copy tax transaction id' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('tax_sale1'));
    expect(await screen.findByText('Copied')).toBeTruthy();
  });
});
