import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn(), replace: vi.fn() }),
}));

import ordersMessages from '../../../messages/en/orders.json';
import { ReturnRequestForm } from './return-request-form';
import type { OrderLineView } from '@shopnetic/contracts';

const baseLine: OrderLineView = {
  id: '01950000-0000-7000-8000-000000000001',
  offerId: '01950000-0000-7000-8000-000000000002',
  variantId: '01950000-0000-7000-8000-000000000003',
  productId: '01950000-0000-7000-8000-000000000004',
  title: 'Ceramic Mug',
  mediaKey: null,
  qty: 2,
  unitPriceMinor: 1000,
  listUnitPriceMinor: null,
  onSale: false,
  lineTotalMinor: 2000,
  taxMinor: 160,
  platformDiscountMinor: 0,
  sellerDiscountMinor: 0,
  dealDiscountMinor: 0,
  volumeBps: 0,
  changedMindReturnable: true,
  campaignPlatformDiscountMinor: 0,
  campaignSellerDiscountMinor: 0,
};

function renderForm(lines: OrderLineView[] = [baseLine]) {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={ordersMessages}>
      <ReturnRequestForm
        locale="en"
        orderNumber="SN-261211-AAAAAA"
        subOrderId="01950000-0000-7000-8000-000000000010"
        currency="USD"
        lines={lines}
      />
    </NextIntlClientProvider>,
  );
}

describe('ReturnRequestForm (RT1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows validation errors for missing reason, seller-fault without photo, and note > 500', async () => {
    renderForm();

    // Submit with no reason selected
    fireEvent.click(screen.getByRole('button', { name: 'Submit return request' }));
    expect(await screen.findByText('Choose a reason for each selected item.')).toBeTruthy();

    // Pick seller-fault reason without photos, and note > 500 chars
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'damaged' } });
    fireEvent.change(screen.getByLabelText(/Details/), { target: { value: 'x'.repeat(501) } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit return request' }));

    expect(
      await screen.findByText('Please upload at least 1 photo for seller-fault reasons.'),
    ).toBeTruthy();
    expect(await screen.findByText('Keep your note to 500 characters or fewer.')).toBeTruthy();
  });

  it('hides changed-mind reasons for non-returnable items and hides Replace for changed-mind', () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={ordersMessages}>
        <ReturnRequestForm
          locale="en"
          orderNumber="SN-261211-AAAAAA"
          subOrderId="01950000-0000-7000-8000-000000000010"
          currency="USD"
          lines={[{ ...baseLine, changedMindReturnable: false }]}
        />
      </NextIntlClientProvider>,
    );
    expect(html).toContain('Changed-mind returns are not available for this item.');
    expect(html).not.toContain('no_longer_needed');
    expect(html).not.toContain('Replace (no extra charge)');
  });

  it('shows Replace only for seller-fault and renders live refund preview', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/preview')) {
        return new Response(
          JSON.stringify({
            data: {
              itemsMinor: 1000,
              itemTaxMinor: 80,
              shippingMinor: 0,
              shippingTaxMinor: 0,
              pickupFeeMinor: 499,
              walletPartMinor: 0,
              totalMinor: 581,
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ data: {} }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderForm();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'no_longer_needed' } });

    expect(screen.queryByText('Replace (no extra charge)')).toBeNull();
    expect(await screen.findByText('$5.81')).toBeTruthy();

    // Switch to seller-fault -> Replace becomes visible
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'damaged' } });
    expect(screen.getByText('Replace (no extra charge)')).toBeTruthy();
  });

  it('prevents double submit, handles offline, and preserves input on 500', async () => {
    // 1. Offline check
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    renderForm();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'no_longer_needed' } });
    fireEvent.change(screen.getByLabelText(/Details/), { target: { value: 'Keep this note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit return request' }));
    expect(
      await screen.findByText('You appear to be offline. Check your connection and try again.'),
    ).toBeTruthy();

    // 2. 500 keeps typed input + double submit sends one request
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    let resolvePost!: (res: Response) => void;
    let postCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/preview')) {
        return new Response(
          JSON.stringify({
            data: {
              itemsMinor: 1000,
              itemTaxMinor: 80,
              shippingMinor: 0,
              shippingTaxMinor: 0,
              pickupFeeMinor: 499,
              walletPartMinor: 0,
              totalMinor: 581,
            },
          }),
          { status: 200 },
        );
      }
      postCalls += 1;
      return new Promise<Response>((r) => {
        resolvePost = r;
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const submitBtn = screen.getByRole('button', { name: 'Submit return request' });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    await waitFor(() => expect(postCalls).toBe(1));
    resolvePost(new Response(JSON.stringify({ error: { code: 'INTERNAL' } }), { status: 500 }));

    expect(
      await screen.findByText('Could not submit your return request. Please try again.'),
    ).toBeTruthy();
    expect((screen.getByLabelText(/Details/) as HTMLTextAreaElement).value).toBe('Keep this note');
  });

  it('keeps the uploaded photo key from the API answer (fileKey) and shows its name', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/reviews/upload-url') {
        return new Response(
          JSON.stringify({
            data: {
              uploadUrl: 'http://localhost:4000/admin/v1/storage/upload?key=k',
              fileKey: 'returns/acc-1/1797239486459-d1c0ac92-damage.png',
              publicUrl: 'http://localhost:4000/media/returns/acc-1/2026/12/damage.png',
            },
          }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { container } = renderForm();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'damaged' } });
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error('no file input');
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'damage.png', { type: 'image/png' })] },
    });
    expect(await screen.findByText('damage.png')).toBeTruthy();
    expect(screen.queryByText('Could not upload photo. Please try again.')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('shows the upload error instead of crashing when the answer has no key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify({ data: { uploadUrl: 'x' } }), { status: 200 }),
      ),
    );
    const { container } = renderForm();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'damaged' } });
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error('no file input');
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'damage.png', { type: 'image/png' })] },
    });
    expect(await screen.findByText('Could not upload photo. Please try again.')).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
