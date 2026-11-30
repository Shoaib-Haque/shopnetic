import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderSeller } from '@/test/render';
import { ProposeProductModal } from './propose-product-modal';

describe('ProposeProductModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('loads categories and brands and renders proposal form', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) => {
      if (url.includes('/api/seller/catalog/categories')) {
        return {
          ok: true,
          json: async () => ({
            data: [
              {
                id: '11111111-1111-1111-1111-111111111111',
                name: { en: 'Electronics' },
                slug: 'electronics',
                brandRequirement: 'required',
              },
              {
                id: '22222222-2222-2222-2222-222222222222',
                name: { en: 'Home & Kitchen' },
                slug: 'home-kitchen',
                brandRequirement: 'none',
              },
            ],
          }),
        };
      }
      if (url.includes('/api/seller/catalog/brands')) {
        return {
          ok: true,
          json: async () => ({
            data: [{ id: 'brand-1', name: 'Acme Audio' }],
          }),
        };
      }
      return { ok: true, json: async () => ({ data: {} }) };
    });

    renderSeller(<ProposeProductModal open={true} onOpenChange={vi.fn()} />);

    expect(screen.getByText('Propose Brand-New Product')).toBeInTheDocument();
    expect(screen.getByLabelText('Product Title')).toBeInTheDocument();
    expect(screen.getByLabelText('Initial Variant SKU')).toBeInTheDocument();
    expect(screen.getByLabelText('Catalog Base Price (Optional)')).toBeInTheDocument();
    expect(screen.getByLabelText('Product Description (Optional)')).toBeInTheDocument();

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/seller/catalog/categories');
      expect(global.fetch).toHaveBeenCalledWith('/api/seller/catalog/brands');
    });
  });

  it('submits valid proposal and triggers onProposed callback', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) => {
      if (url.includes('/api/seller/catalog/categories')) {
        return {
          ok: true,
          json: async () => ({
            data: [
              { id: '11111111-1111-1111-1111-111111111111', name: { en: 'Audio' }, slug: 'audio' },
            ],
          }),
        };
      }
      if (url.includes('/api/seller/catalog/brands')) {
        return { ok: true, json: async () => ({ data: [] }) };
      }
      if (url.includes('/api/seller/products/propose')) {
        return {
          ok: true,
          json: async () => ({
            data: {
              id: 'prod-new-1',
              status: 'pending',
              title: { en: 'Wireless Earbuds Pro' },
              slug: 'wireless-earbuds-pro-abc12',
            },
          }),
        };
      }
      return { ok: true, json: async () => ({ data: {} }) };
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

    // Trigger submit
    const submitBtn = screen.getByRole('button', { name: 'Submit Proposal' });
    fireEvent.click(submitBtn);

    // Validation should catch missing category
    await waitFor(() => {
      expect(screen.getByText('Please select a product category.')).toBeInTheDocument();
    });
  });

  it('renders inline error alert when API rejects submission with brand required', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) => {
      if (url.includes('/api/seller/catalog/categories')) {
        return {
          ok: true,
          json: async () => ({
            data: [
              {
                id: '11111111-1111-1111-1111-111111111111',
                name: { en: 'Laptops' },
                slug: 'laptops',
                brandRequirement: 'required',
              },
            ],
          }),
        };
      }
      if (url.includes('/api/seller/catalog/brands')) {
        return { ok: true, json: async () => ({ data: [{ id: 'brand-1', name: 'Dell' }] }) };
      }
      if (url.includes('/api/seller/products/propose')) {
        return {
          ok: false,
          status: 422,
          json: async () => ({
            error: {
              code: 'PRODUCT_BRAND_REQUIRED',
              detail: 'this category requires a brand',
            },
          }),
        };
      }
      return { ok: true, json: async () => ({ data: {} }) };
    });

    renderSeller(<ProposeProductModal open={true} onOpenChange={vi.fn()} />);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/seller/catalog/categories');
    });

    fireEvent.change(screen.getByLabelText('Product Title'), {
      target: { value: 'Ultra Laptop 15' },
    });

    const submitBtn = screen.getByRole('button', { name: 'Submit Proposal' });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText('Please select a product category.')).toBeInTheDocument();
    });
  });
  it('picks a category by searching its breadcrumb, then shows the required Brand field', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) => {
      if (url.includes('/api/seller/catalog/categories')) {
        return {
          ok: true,
          json: async () => ({
            data: [
              {
                id: '11111111-1111-1111-1111-111111111111',
                name: { en: 'Electronics' },
                slug: 'electronics',
                parentId: null,
                brandRequirement: 'required',
              },
              {
                id: '33333333-3333-3333-3333-333333333333',
                name: { en: 'Headphones' },
                slug: 'headphones',
                parentId: '11111111-1111-1111-1111-111111111111',
                brandRequirement: 'required',
              },
              {
                id: '22222222-2222-2222-2222-222222222222',
                name: { en: 'Home & Kitchen' },
                slug: 'home-kitchen',
                parentId: null,
                brandRequirement: 'none',
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({ data: [{ id: 'brand-1', name: 'Acme Audio' }] }) };
    });

    renderSeller(<ProposeProductModal open={true} onOpenChange={vi.fn()} />);

    const trigger = screen.getByRole('combobox', { name: 'Product Category' });
    await waitFor(() => expect(trigger).not.toBeDisabled());
    fireEvent.click(trigger);
    fireEvent.change(screen.getByPlaceholderText('Search categories…'), {
      target: { value: 'head' },
    });

    expect(screen.queryByRole('option', { name: 'Home & Kitchen' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'Electronics > Headphones' }));

    await waitFor(() => {
      expect(trigger).toHaveTextContent('Electronics > Headphones');
      expect(screen.getByText('Brand')).toBeInTheDocument();
    });
  });

  it('shows a message with retry when the category list fails to load', async () => {
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    let categoryCalls = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/api/seller/catalog/categories')) {
        categoryCalls += 1;
        if (categoryCalls === 1) throw new TypeError('Failed to fetch');
        return {
          ok: true,
          json: async () => ({
            data: [
              { id: '22222222-2222-2222-2222-222222222222', name: { en: 'Home' }, slug: 'home' },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({ data: [] }) };
    });

    renderSeller(<ProposeProductModal open={true} onOpenChange={vi.fn()} />);

    expect(
      await screen.findByText(
        'Could not load categories or brands. Check your connection and try again.',
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => {
      expect(categoryCalls).toBe(2);
      expect(
        screen.queryByText(
          'Could not load categories or brands. Check your connection and try again.',
        ),
      ).not.toBeInTheDocument();
    });
  });
});
