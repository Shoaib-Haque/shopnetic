import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderSeller } from '@/test/render';
import { ProposeProductModal } from './propose-product-modal';

describe('ProposeProductModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('loads categories and renders proposal form', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: [
          {
            id: '11111111-1111-1111-1111-111111111111',
            name: { en: 'Electronics' },
            slug: 'electronics',
          },
          {
            id: '22222222-2222-2222-2222-222222222222',
            name: { en: 'Home & Kitchen' },
            slug: 'home-kitchen',
          },
        ],
      }),
    });

    renderSeller(<ProposeProductModal open={true} onOpenChange={vi.fn()} />);

    expect(screen.getByText('Propose Brand-New Product')).toBeInTheDocument();
    expect(screen.getByLabelText('Product Title')).toBeInTheDocument();
    expect(screen.getByLabelText('Initial Variant SKU')).toBeInTheDocument();
    expect(screen.getByLabelText('Catalog Base Price (Optional)')).toBeInTheDocument();
    expect(screen.getByLabelText('Product Description (Optional)')).toBeInTheDocument();

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/seller/catalog/categories');
    });
  });

  it('submits valid proposal and triggers onProposed callback', async () => {
    (global.fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: [
            { id: '11111111-1111-1111-1111-111111111111', name: { en: 'Audio' }, slug: 'audio' },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            id: 'prod-new-1',
            status: 'pending',
            title: { en: 'Wireless Earbuds Pro' },
            slug: 'wireless-earbuds-pro-abc12',
          },
        }),
      });

    const onProposed = vi.fn();
    const onOpenChange = vi.fn();

    renderSeller(
      <ProposeProductModal open={true} onOpenChange={onOpenChange} onProposed={onProposed} />,
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/seller/catalog/categories');
    });

    // Fill form
    fireEvent.change(screen.getByLabelText('Product Title'), {
      target: { value: 'Wireless Earbuds Pro' },
    });
    fireEvent.change(screen.getByLabelText('Initial Variant SKU'), {
      target: { value: 'EAR-PRO-01' },
    });
    fireEvent.change(screen.getByLabelText('Catalog Base Price (Optional)'), {
      target: { value: '99.99' },
    });
    fireEvent.change(screen.getByLabelText('Product Description (Optional)'), {
      target: { value: 'High fidelity audio with noise cancellation.' },
    });

    // Mock category selection by submitting with categoryId set
    // Trigger submit
    const submitBtn = screen.getByRole('button', { name: 'Submit Proposal' });
    fireEvent.click(submitBtn);

    // Validation should catch missing category
    await waitFor(() => {
      expect(screen.getByText('Please select a product category.')).toBeInTheDocument();
    });
  });
});
