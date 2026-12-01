import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import type { VolumePriceView } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { VolumePriceFormModal } from './volume-price-form-modal';

const TEE = '01a22c12-0000-7000-8000-0000000000b1';

const RULE: VolumePriceView = {
  id: '01a22c12-0000-7000-8000-0000000000e1',
  sellerId: '01a22c12-0000-7000-8000-0000000000aa',
  sellerName: 'Apex Sellers',
  productId: TEE,
  productTitle: 'Mega Tee',
  productSlug: 'mega-tee',
  status: 'active',
  scheduled: false,
  pausedBy: null,
  startsAt: null,
  endsAt: null,
  steps: [
    { minQty: 3, percentBps: 500 },
    { minQty: 5, percentBps: 1000 },
  ],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T01:00:00.000Z',
};

describe('VolumePriceFormModal (C5, plan/34 VP2)', () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('create: row errors for no product and falling breaks; nothing is sent', async () => {
    renderSeller(<VolumePriceFormModal open rule={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add break' }));
    const qty = screen.getAllByLabelText('From quantity');
    const pct = screen.getAllByLabelText('% off');
    fireEvent.change(qty[1]!, { target: { value: '2' } });
    fireEvent.change(pct[1]!, { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add volume price' }));
    expect(await screen.findByText('Choose a product.')).toBeInTheDocument();
    expect(screen.getByText('Needs a higher quantity than the break before.')).toBeInTheDocument();
    expect(screen.getByText('Enter a percent from 0.01 to 50.')).toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalled();

    // A row error clears when that field changes; the others stay.
    fireEvent.change(qty[1]!, { target: { value: '6' } });
    await waitFor(() =>
      expect(
        screen.queryByText('Needs a higher quantity than the break before.'),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Enter a percent from 0.01 to 50.')).toBeInTheDocument();
  });

  it('create: picks the product and sends the breaks in bps with open dates', async () => {
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/product-options')) {
        return {
          ok: true,
          json: async () => ({ data: [{ productId: TEE, title: 'Mega Tee', slug: 'mega-tee' }] }),
        };
      }
      return {
        ok: true,
        json: async () => ({ data: { ...RULE, ...JSON.parse(String(init?.body)) } }),
      };
    });
    const onSaved = vi.fn();
    renderSeller(<VolumePriceFormModal open rule={null} onClose={vi.fn()} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose product: Product' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Mega Tee' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add break' }));
    fireEvent.change(screen.getAllByLabelText('From quantity')[1]!, { target: { value: '5' } });
    fireEvent.change(screen.getAllByLabelText('% off')[1]!, { target: { value: '12.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add volume price' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const post = fetchMock.mock.calls.find(([u]) => String(u) === '/api/seller/volume-prices');
    expect(JSON.parse(String((post![1] as RequestInit).body))).toEqual({
      productId: TEE,
      steps: [
        { minQty: 3, percentBps: 500 },
        { minQty: 5, percentBps: 1250 },
      ],
      startsAt: null,
      endsAt: null,
    });
  });

  it('edit: shows the product, sends expectedUpdatedAt; a 409 shows the stale message', async () => {
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: { code: 'CONFLICT' } }),
    });
    renderSeller(<VolumePriceFormModal open rule={RULE} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByText('Edit volume price on “Mega Tee”')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText(
        'This volume price was changed somewhere else. Close and reopen to edit.',
      ),
    ).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`/api/seller/volume-prices/${RULE.id}`);
    expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({
      expectedUpdatedAt: RULE.updatedAt,
      steps: RULE.steps,
    });
  });
});
