import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import type { BogoDealView } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { BogoDealFormModal } from './bogo-deal-form-modal';

const SELLER = '01a22c12-0000-7000-8000-0000000000aa';
const TEE = '01a22c12-0000-7000-8000-0000000000b1';
const PACK = '01a22c12-0000-7000-8000-0000000000b2';

function deal(over: Partial<BogoDealView> = {}): BogoDealView {
  return {
    id: '01a22c12-0000-7000-8000-0000000000d1',
    ownerType: 'platform',
    sellerId: SELLER,
    sellerName: 'Apex Sellers',
    name: 'Tee + volume pack',
    buyQty: 1,
    getQty: 1,
    rewardKind: 'percent',
    percentBps: 5000,
    amountMinor: null,
    maxSetsPerOrder: null,
    appliesToSaleItems: false,
    status: 'active',
    pausedBy: null,
    budgetMinor: 50_000,
    spentMinor: 0,
    hasUses: false,
    startsAt: '2026-11-01T00:00:00.000Z',
    endsAt: '2027-11-01T00:00:00.000Z',
    buyProducts: [{ productId: TEE, title: 'Mega Tee', slug: 'fx-mega-variants' }],
    getProducts: [{ productId: PACK, title: 'Volume 12', slug: 'fx-vol-12' }],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
    ...over,
  };
}

describe('BogoDealFormModal (admin)', () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('keeps the % value through a reward-kind round trip and sends it on save', async () => {
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: deal({ percentBps: 2500 }) }),
    });
    const onSaved = vi.fn();
    renderAdmin(<BogoDealFormModal open deal={deal()} onClose={vi.fn()} onSaved={onSaved} />);

    const percent = screen.getByLabelText('Percent off (%)');
    expect((percent as HTMLInputElement).value).toBe('50');
    fireEvent.change(percent, { target: { value: '25' } });

    // Switch to $ off (the % field goes away), type an amount, then back to %.
    const kind = screen.getByLabelText('Reward on the get items');
    fireEvent.click(kind);
    fireEvent.click(await screen.findByRole('option', { name: '$ off' }));
    expect(screen.queryByLabelText('Percent off (%)')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount off per item ($)'), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByLabelText('Reward on the get items'));
    fireEvent.click(await screen.findByRole('option', { name: '% off' }));
    expect((screen.getByLabelText('Percent off (%)') as HTMLInputElement).value).toBe('25');

    fireEvent.click(screen.getByRole('button', { name: 'Save deal' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      rewardKind: 'percent',
      percentBps: 2500,
      amountMinor: null,
      buyProductIds: [TEE],
      getProductIds: [PACK],
      expectedUpdatedAt: '2026-11-02T00:00:00.000Z',
    });
  });

  it('a used deal locks its terms and sends only the editable fields', async () => {
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: deal() }) });
    renderAdmin(
      <BogoDealFormModal open deal={deal({ hasUses: true })} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    expect(screen.getByText(/has been used in an order/)).toBeInTheDocument();
    expect(screen.getByLabelText('Buy (qty)')).toBeDisabled();
    expect(screen.getByLabelText('Percent off (%)')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save deal' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as Record<
      string,
      unknown
    >;
    expect(Object.keys(body).sort()).toEqual(
      ['budgetMinor', 'endsAt', 'expectedUpdatedAt', 'maxSetsPerOrder', 'name'].sort(),
    );
  });

  it('create: row errors for name, seller and empty lists; nothing is sent', async () => {
    renderAdmin(<BogoDealFormModal open deal={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create deal' }));
    expect(await screen.findByText('Enter a deal name.')).toBeInTheDocument();
    expect(screen.getByText('Choose a seller.')).toBeInTheDocument();
    expect(screen.getAllByText('Add at least one product.')).toHaveLength(2);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('a row error clears as soon as that field changes; the others stay', async () => {
    renderAdmin(<BogoDealFormModal open deal={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create deal' }));
    expect(await screen.findByText('Enter a deal name.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Tee deal' } });
    await waitFor(() => expect(screen.queryByText('Enter a deal name.')).not.toBeInTheDocument());
    expect(screen.getByText('Choose a seller.')).toBeInTheDocument();
  });

  it('shows the quoted title when editing', () => {
    renderAdmin(<BogoDealFormModal open deal={deal()} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByText('Edit deal “Tee + volume pack”')).toBeInTheDocument();
  });

  it('shows a localized label instead of the raw seller UUID when sellerName is missing (RV-86)', () => {
    renderAdmin(
      <BogoDealFormModal
        open
        deal={deal({ sellerName: null })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    expect(screen.queryByText(SELLER)).not.toBeInTheDocument();
    expect(screen.getByText('Unknown seller')).toBeInTheDocument();
  });
});
