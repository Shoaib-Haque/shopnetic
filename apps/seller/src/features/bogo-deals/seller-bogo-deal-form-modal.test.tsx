import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderSeller } from '@/test/render';
import { SellerBogoDealFormModal } from './seller-bogo-deal-form-modal';

const TEE = '01a22c12-0000-7000-8000-0000000000b1';

describe('SellerBogoDealFormModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('picks products from search, keeps $ off through a kind round trip, and creates', async () => {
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
        json: async () => ({ data: { id: 'x', ...JSON.parse(String(init?.body)) } }),
      };
    });
    const onSaved = vi.fn();
    renderSeller(<SellerBogoDealFormModal open deal={null} onClose={vi.fn()} onSaved={onSaved} />);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Tee deal' } });
    for (const list of ['Buy list', 'Get list']) {
      const trigger = screen.getByRole('button', { name: `Add product: ${list}` });
      fireEvent.click(trigger);
      fireEvent.click(await screen.findByRole('option', { name: 'Mega Tee' }));
      fireEvent.click(trigger); // close this list before opening the next
      await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    }
    expect(screen.getAllByRole('button', { name: 'Remove Mega Tee' })).toHaveLength(2);

    fireEvent.click(screen.getByLabelText('Reward on the get items'));
    fireEvent.click(await screen.findByRole('option', { name: '$ off' }));
    fireEvent.change(screen.getByLabelText('Amount off per item ($)'), {
      target: { value: '4.50' },
    });
    fireEvent.click(screen.getByLabelText('Reward on the get items'));
    fireEvent.click(await screen.findByRole('option', { name: 'Free' }));
    expect(screen.queryByLabelText('Amount off per item ($)')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Reward on the get items'));
    fireEvent.click(await screen.findByRole('option', { name: '$ off' }));
    expect((screen.getByLabelText('Amount off per item ($)') as HTMLInputElement).value).toBe(
      '4.50',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Create deal' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const post = fetchMock.mock.calls.find(
      (c) => String(c[0]) === '/api/seller/bogo-deals' && (c[1] as RequestInit).method === 'POST',
    );
    expect(JSON.parse(String((post![1] as RequestInit).body))).toMatchObject({
      ownerType: 'seller',
      name: 'Tee deal',
      rewardKind: 'fixed',
      amountMinor: 450,
      percentBps: null,
      buyProductIds: [TEE],
      getProductIds: [TEE],
    });
  });
});
