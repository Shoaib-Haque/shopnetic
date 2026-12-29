import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import type { Product } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { ProposalsView, proposalState } from './proposals-view';

const CAT = '11111111-1111-1111-1111-111111111111';
const PHOTO = '33333333-3333-4333-8333-333333333333';

function product(over: Partial<Product>): Product {
  return {
    id: 'p-1',
    categoryId: CAT,
    brandId: null,
    title: { en: 'Desk Lamp' },
    description: null,
    slug: 'desk-lamp',
    status: 'pending',
    basePriceMinor: null,
    currency: null,
    spec: {},
    proposedBySellerId: 'sel-1',
    taxCode: null,
    lastReviewNote: null,
    createdAt: '2026-11-30T09:00:00.000Z',
    updatedAt: '2026-11-30T09:00:00.000Z',
    ...over,
  };
}

describe('ProposalsView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('maps review states (rejection is draft + note)', () => {
    expect(proposalState(product({ status: 'pending' }))).toBe('pending');
    expect(proposalState(product({ status: 'active' }))).toBe('approved');
    expect(proposalState(product({ status: 'draft', lastReviewNote: 'Bad title' }))).toBe(
      'rejected',
    );
    expect(proposalState(product({ status: 'draft' }))).toBe('draft');
  });

  it('shows the sales tax category staff set, read only (plan/33 TX-T5)', () => {
    vi.mocked(global.fetch).mockImplementation(
      async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
    );
    renderSeller(
      <ProposalsView
        initialProposals={[
          product({
            effectiveTaxCode: {
              code: 'txcd_30011000',
              source: 'category',
              categoryId: CAT,
              name: 'Clothing & Footwear',
            },
          }),
        ]}
      />,
    );
    expect(screen.getByTestId('proposal-tax-code')).toHaveTextContent(
      'Sales tax category: Clothing & Footwear',
    );
    expect(screen.queryByRole('combobox', { name: /tax/i })).toBeNull();
  });

  it('says what an old proposal still needs and what an approved one waits for (Q36)', () => {
    vi.mocked(global.fetch).mockImplementation(
      async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
    );
    renderSeller(
      <ProposalsView
        initialProposals={[product({}), product({ id: 'p-9', status: 'active', slug: 'b' })]}
      />,
    );
    expect(screen.getByText('Needed before it can go live: a photo, a price.')).toBeInTheDocument();
    expect(screen.getByText(/Buyers can order once your offer has stock/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open offers' })).toHaveAttribute('href', '/en/offers');
  });

  it('shows status and reviewer note, and resubmits a rejected proposal', async () => {
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/catalog/categories')) {
        return {
          ok: true,
          json: async () => ({
            data: [{ id: CAT, name: { en: 'Home' }, slug: 'home', brandRequirement: 'none' }],
          }),
        };
      }
      if (url.includes('/catalog/brands')) return { ok: true, json: async () => ({ data: [] }) };
      if (url.includes('/products/proposed/p-2') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { title: { en: string } };
        return {
          ok: true,
          json: async () => ({
            data: product({
              id: 'p-2',
              title: body.title,
              status: 'pending',
              updatedAt: '2026-11-30T11:00:00.000Z',
            }),
          }),
        };
      }
      return { ok: true, json: async () => ({ data: [] }) };
    });

    renderSeller(
      <ProposalsView
        initialProposals={[
          product({ id: 'p-1', title: { en: 'Desk Lamp' }, status: 'pending' }),
          product({
            id: 'p-2',
            title: { en: 'Lamp' },
            status: 'draft',
            lastReviewNote: 'Title is too vague',
            basePriceMinor: '2000',
            currency: 'USD',
            photos: [{ id: PHOTO, url: 'http://media.test/a.jpg', width: 900, height: 900 }],
            updatedAt: '2026-11-30T10:00:00.000Z',
          }),
        ]}
      />,
    );

    expect(screen.getByText('Pending review')).toBeInTheDocument();
    expect(screen.getByText('Rejected')).toBeInTheDocument();
    expect(screen.getByText('Title is too vague')).toBeInTheDocument();
    // Only the rejected one can be resubmitted.
    const buttons = screen.getAllByRole('button', { name: 'Edit and resubmit' });
    expect(buttons).toHaveLength(1);

    fireEvent.click(buttons[0]!);
    expect(await screen.findByText('Edit and resubmit proposal')).toBeInTheDocument();
    const title = screen.getByLabelText('Product Title');
    expect((title as HTMLInputElement).value).toBe('Lamp');
    expect(screen.queryByLabelText('Initial Variant SKU')).not.toBeInTheDocument();

    fireEvent.change(title, { target: { value: 'Brass Desk Lamp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Resubmit for review' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/seller/products/proposed/p-2',
        expect.objectContaining({ method: 'PUT' }),
      );
    });
    const putCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/p-2'));
    const sent = JSON.parse(String((putCall?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(sent).toMatchObject({
      title: { en: 'Brass Desk Lamp' },
      expectedUpdatedAt: '2026-11-30T10:00:00.000Z',
    });

    await waitFor(() => {
      expect(screen.getAllByText('Pending review')).toHaveLength(2);
      expect(screen.queryByText('Rejected')).not.toBeInTheDocument();
    });
  });
});
