import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import type { Offer, Warehouse } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { OfferList } from './offer-list';

// The read-only tax line has its own tests (tax-code-line.test.tsx); keep its fetch out of the
// ordered fetch mocks here.
vi.mock('./tax-code-line', () => ({ TaxCodeLine: () => null }));

describe('OfferList', () => {
  const baseWarehouses: Warehouse[] = [
    {
      id: 'wh-1',
      sellerId: 'sel-1',
      name: 'Central Hub',
      isDefault: true,
      address: {
        line1: '123 Test Rd',
        city: 'Dallas',
        state: 'TX',
        postalCode: '75001',
        country: 'US',
      },
      createdAt: '2026-10-01T10:00:00.000Z',
      updatedAt: '2026-10-01T10:00:00.000Z',
      deletedAt: null,
    },
  ];

  const baseOffers: Offer[] = [
    {
      id: 'off-1',
      sellerId: 'sel-1',
      sellerName: 'Apex Goods',
      shopSlug: 'apex-goods',
      variantId: 'var-1',
      skuCode: 'ELEC-PRO-64',
      status: 'active',
      priceMinor: '19999',
      currency: 'USD',
      salePriceMinor: null,
      saleStartsAt: null,
      saleEndsAt: null,
      compareAtMinor: '24999',
      condition: 'new',
      conditionNotes: null,
      handlingDays: 1,
      changedMindReturnable: true,
      minQty: 1,
      maxQty: 10,
      isProductLive: true,
      productTitle: { en: 'Pro Smartphone 64GB' },
      totalOnHand: 50,
      totalAvailable: 45,
      isBuyboxWinner: true,
      stocks: [
        {
          id: 'stk-1',
          warehouseId: 'wh-1',
          warehouseName: 'Central Hub',
          onHand: 50,
          reserved: 5,
          available: 45,
          safetyStock: 5,
          backorder: false,
          restockEta: null,
        },
      ],
      createdAt: '2026-10-01T10:00:00.000Z',
      updatedAt: '2026-10-01T10:00:00.000Z',
      deletedAt: null,
    },
    {
      id: 'off-2',
      sellerId: 'sel-1',
      sellerName: 'Apex Goods',
      shopSlug: 'apex-goods',
      variantId: 'var-2',
      skuCode: 'ELEC-PRO-128',
      status: 'paused',
      priceMinor: '24999',
      currency: 'USD',
      salePriceMinor: null,
      saleStartsAt: null,
      saleEndsAt: null,
      compareAtMinor: null,
      condition: 'refurbished_like_new',
      conditionNotes: 'Like new in box',
      handlingDays: 2,
      minQty: 1,
      maxQty: null,
      isProductLive: true,
      productTitle: { en: 'Pro Smartphone 128GB' },
      totalOnHand: 0,
      totalAvailable: 0,
      isBuyboxWinner: false,
      stocks: [],
      createdAt: '2026-10-02T10:00:00.000Z',
      updatedAt: '2026-10-02T10:00:00.000Z',
      deletedAt: null,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('says which campaign an offer is in and at what price, or that it sold out (plan/49 CM2b)', () => {
    const [first, second] = baseOffers;
    if (!first || !second) throw new Error('fixtures');
    renderSeller(
      <OfferList
        initialOffers={[
          { ...first, campaign: { name: '12.12 Sale', priceMinor: '14999', soldOut: false } },
          { ...second, campaign: { name: 'Flash Friday', priceMinor: '19999', soldOut: true } },
        ]}
        warehouses={baseWarehouses}
        locale="en"
      />,
    );
    expect(screen.getByText('In campaign 12.12 Sale at USD 149.99')).toBeInTheDocument();
    expect(screen.getByText('Sold out at the deal price in Flash Friday')).toBeInTheDocument();
  });

  it('renders initial offers list with details and buybox status', () => {
    renderSeller(<OfferList initialOffers={baseOffers} warehouses={baseWarehouses} locale="en" />);

    expect(screen.getByText('Pro Smartphone 64GB')).toBeInTheDocument();
    expect(screen.getByText('Pro Smartphone 128GB')).toBeInTheDocument();
    expect(screen.getByText('SKU: ELEC-PRO-64')).toBeInTheDocument();
    expect(screen.getByText('USD 199.99')).toBeInTheDocument();
    expect(screen.getByText('50 on hand')).toBeInTheDocument();
    expect(screen.getByText('45 available')).toBeInTheDocument();
    expect(screen.getByText('Winning Buy Box')).toBeInTheDocument();
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Paused').length).toBeGreaterThan(0);
  });

  it('loads the next page of offers with the cursor and appends it', async () => {
    const third: Offer = {
      ...baseOffers[0]!,
      id: 'off-3',
      variantId: 'var-3',
      skuCode: 'ELEC-PRO-256',
      productTitle: { en: 'Pro Smartphone 256GB' },
      isBuyboxWinner: false,
    };
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: baseOffers, meta: { total: 3, nextCursor: 'cur-2' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: [third], meta: { total: 3 } }),
      });

    renderSeller(
      <OfferList
        initialOffers={baseOffers}
        initialNextCursor="cur-2"
        warehouses={baseWarehouses}
        locale="en"
      />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));

    await waitFor(() => {
      expect(screen.getByText('Pro Smartphone 256GB')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenLastCalledWith(expect.stringContaining('cursor=cur-2'));
    expect(screen.getByText('Pro Smartphone 64GB')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('renders empty state when no offers exist', () => {
    renderSeller(<OfferList initialOffers={[]} warehouses={baseWarehouses} locale="en" />);

    expect(screen.getByText('No offers created yet')).toBeInTheDocument();
  });

  it('says that loading failed instead of "no offers yet", and tries again (RV-32)', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('{}', { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: baseOffers }), { status: 200 }));
    global.fetch = fetchMock;
    renderSeller(
      <OfferList initialOffers={[]} initialFailed warehouses={baseWarehouses} locale="en" />,
    );
    expect(screen.getByText('Could not load your offers. Try again.')).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('No offers created yet')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Pro Smartphone 64GB')).toBeInTheDocument();
  });

  it('renders no matches state and clears filters when search returns empty results', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: [],
        meta: { total: 0 },
      }),
    });

    renderSeller(<OfferList initialOffers={baseOffers} warehouses={baseWarehouses} locale="en" />);

    const searchInput = screen.getByPlaceholderText('Search by product, variant, or SKU…');
    fireEvent.change(searchInput, { target: { value: 'nonexistent-query' } });

    await waitFor(() => {
      expect(screen.getByText('No matching offers found')).toBeInTheDocument();
      expect(screen.getByText('Clear filters')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Clear filters'));

    expect((searchInput as HTMLInputElement).value).toBe('');
  });

  it('filters by status tabs when clicked', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: [baseOffers[0]],
        meta: { total: 1 },
      }),
    });

    renderSeller(<OfferList initialOffers={baseOffers} warehouses={baseWarehouses} locale="en" />);

    const activeTab = screen.getByRole('button', { name: 'Active' });
    fireEvent.click(activeTab);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('status=active'));
    });
  });

  it('pauses an active offer and resumes a paused offer', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: { ...baseOffers[0], status: 'paused' },
      }),
    });

    renderSeller(<OfferList initialOffers={baseOffers} warehouses={baseWarehouses} locale="en" />);

    const pauseButtons = screen.getAllByTitle('Pause Offer');
    fireEvent.click(pauseButtons[0]!);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/seller/offers/off-1'),
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ status: 'paused', expectedUpdatedAt: baseOffers[0]!.updatedAt }),
        }),
      );
    });
  });

  it('opens and displays buy box standing dialog with factor details (decision 2)', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: {
          isWinning: false,
          blockedBy: 'price',
        },
      }),
    });

    renderSeller(<OfferList initialOffers={baseOffers} warehouses={baseWarehouses} locale="en" />);

    const viewStandingBtns = screen.getAllByText('View Buy Box Standing');
    fireEvent.click(viewStandingBtns[0]!);

    await waitFor(() => {
      expect(screen.getByText('Buy Box Standing')).toBeInTheDocument();
      expect(screen.getByText('Competitive Price')).toBeInTheDocument();
      expect(
        screen.getByText(
          /specific competitor prices, identities, and margins are strictly confidential/i,
        ),
      ).toBeInTheDocument();
    });
  });

  it('opens stock adjustment modal and submits stock update', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: {
          ...baseOffers[0],
          totalOnHand: 80,
          totalAvailable: 75,
        },
      }),
    });

    renderSeller(<OfferList initialOffers={baseOffers} warehouses={baseWarehouses} locale="en" />);

    const adjustStockBtns = screen.getAllByRole('button', { name: 'Adjust Stock' });
    fireEvent.click(adjustStockBtns[0]!);

    expect(screen.getByText('Adjust Inventory Stock')).toBeInTheDocument();
    const onHandInput = screen.getByLabelText('Total Units On Hand');
    fireEvent.change(onHandInput, { target: { value: '80' } });

    const saveBtn = screen.getByRole('button', { name: 'Update Stock' });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/seller/offers/off-1/stock/wh-1'),
        expect.objectContaining({
          method: 'PUT',
          body: expect.stringContaining('"onHand":80'),
        }),
      );
    });
  });

  it('updates the Buy Box column from the stock update response without a reload', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: {
          id: 'stk-1',
          warehouseId: 'wh-1',
          warehouseName: 'Central Hub',
          onHand: 0,
          reserved: 0,
          available: 0,
          safetyStock: 0,
          backorder: false,
          restockEta: null,
          offerStatus: 'out_of_stock',
          isBuyboxWinner: false,
        },
      }),
    });

    renderSeller(<OfferList initialOffers={baseOffers} warehouses={baseWarehouses} locale="en" />);
    expect(screen.getAllByText('Winning Buy Box')).toHaveLength(1);

    fireEvent.click(screen.getAllByRole('button', { name: 'Adjust Stock' })[0]!);
    fireEvent.change(screen.getByLabelText('Total Units On Hand'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update Stock' }));

    await waitFor(() => {
      expect(screen.queryAllByText('Winning Buy Box')).toHaveLength(0);
    });
  });

  it('explains a suppressed offer in the Buy Box standing dialog', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: { isWinning: false, blockedBy: 'offerNotActive', offerStatus: 'suppressed' },
      }),
    });

    renderSeller(<OfferList initialOffers={baseOffers} warehouses={baseWarehouses} locale="en" />);
    fireEvent.click(screen.getAllByText('View Buy Box Standing')[0]!);

    await waitFor(() => {
      expect(screen.getByText('Offer not live')).toBeInTheDocument();
      expect(screen.getByText(/Shopnetic has hidden this offer/)).toBeInTheDocument();
      expect(screen.queryByText('Algorithm Factors')).not.toBeInTheDocument();
    });
  });

  it('deletes offer upon confirmation', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: { success: true },
      }),
    });

    renderSeller(<OfferList initialOffers={baseOffers} warehouses={baseWarehouses} locale="en" />);

    const deleteBtns = screen.getAllByTitle('Delete Offer');
    fireEvent.click(deleteBtns[0]!);

    expect(screen.getByRole('heading', { name: 'Delete Offer' })).toBeInTheDocument();
    const confirmBtn = screen.getByRole('button', { name: 'Delete Offer' });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/seller/offers/off-1'),
        expect.objectContaining({
          method: 'DELETE',
        }),
      );
    });
  });

  it('loads an offer with handling_days 20 written by SQL and its edit form shows the field error', async () => {
    const legacyOffer: Offer = {
      ...baseOffers[0]!,
      id: 'off-legacy-20',
      productTitle: { en: 'Legacy 20-Day Product' },
      handlingDays: 20,
    };

    renderSeller(
      <OfferList initialOffers={[legacyOffer]} warehouses={baseWarehouses} locale="en" />,
    );

    expect(screen.getByText('Legacy 20-Day Product')).toBeInTheDocument();

    const editBtn = screen.getByTitle('Edit Offer');
    fireEvent.click(editBtn);

    expect(screen.getByText('Edit Offer')).toBeInTheDocument();

    const submitBtn = screen.getByRole('button', { name: 'Save Changes' });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(
        screen.getByText('Handling time must be an integer between 0 and 5 days.'),
      ).toBeInTheDocument();
    });
  });

  it('after a 409 on edit, loads the latest offer into the form and the list row', async () => {
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        json: async () => ({ error: { code: 'CONFLICT', detail: 'stale' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: { ...baseOffers[0], priceMinor: '15999', updatedAt: '2026-10-05T10:00:00.000Z' },
        }),
      });

    renderSeller(
      <OfferList initialOffers={[baseOffers[0]!]} warehouses={baseWarehouses} locale="en" />,
    );

    fireEvent.click(screen.getByTitle('Edit Offer'));
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/seller/offers/off-1');
      expect(screen.getByText(/We loaded the latest saved values/)).toBeInTheDocument();
      expect(screen.getByDisplayValue('159.99')).toBeInTheDocument();
    });
  });
  describe('?digital= link from the refused-file notice (plan/51 DG1)', () => {
    const OFFER_ID = '00000000-0000-4000-8000-000000000001';
    const digitalOffer = {
      offerId: OFFER_ID,
      productId: '00000000-0000-4000-8000-000000000003',
      productTitle: { en: 'Sample Pack' },
      productKind: 'digital_file',
      sellerId: '00000000-0000-4000-8000-000000000004',
      shopName: 'Apex Goods',
      skuCode: 'PACK-1',
      status: 'under_review',
      review: 'waiting',
      reviewNote: null,
      approvedAt: null,
      sellable: false,
      files: [],
      keys: { free: 0, held: 0, sold: 0, withdrawn: 0 },
      updatedAt: '2026-12-22T08:00:00.000Z',
    };
    const reply = (data: unknown): Response =>
      new Response(JSON.stringify({ data, meta: {} }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    beforeEach(() => {
      (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) =>
        String(url).startsWith('/api/seller/digital/offers/') ? reply(digitalOffer) : reply([]),
      );
    });

    it('opens the files window of an offer on the first page', async () => {
      const listed: Offer = {
        ...baseOffers[0]!,
        id: OFFER_ID,
        productKind: 'digital_file',
        productTitle: { en: 'Sample Pack' },
        status: 'under_review',
      };
      renderSeller(
        <OfferList
          initialOffers={[listed]}
          warehouses={baseWarehouses}
          locale="en"
          digitalAllowed
          openDigitalOfferId={OFFER_ID}
        />,
      );
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('Sample Pack');
    });

    it('loads an offer that is not in the list and opens its files window', async () => {
      renderSeller(
        <OfferList
          initialOffers={baseOffers}
          warehouses={baseWarehouses}
          locale="en"
          digitalAllowed
          openDigitalOfferId={OFFER_ID}
        />,
      );
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('Sample Pack');
      expect(global.fetch).toHaveBeenCalledWith(
        `/api/seller/digital/offers/${OFFER_ID}`,
        undefined,
      );
    });
  });

  it('wraps header actions and keeps the filter row scrollable inside 768px (RV-116)', () => {
    renderSeller(<OfferList initialOffers={baseOffers} warehouses={baseWarehouses} locale="en" />);
    const addButton = screen.getByRole('button', { name: /add offer/i });
    const actionsRow = addButton.parentElement;
    expect(actionsRow).toHaveClass('flex-wrap');
    expect(actionsRow).not.toHaveClass('shrink-0');

    const allTab = screen.getByRole('button', { name: /all/i });
    const tabsRow = allTab.parentElement;
    expect(tabsRow).toHaveClass('min-w-0', 'overflow-x-auto');
    expect(tabsRow?.parentElement).toHaveClass('lg:flex-row');
  });
});
