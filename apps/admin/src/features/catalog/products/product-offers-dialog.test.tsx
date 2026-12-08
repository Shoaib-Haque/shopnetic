import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import {
  plainTextToDoc,
  type Buybox,
  type Offer,
  type Product,
  type SellerWithShop,
  type Variant,
  type Warehouse,
} from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import {
  createOffer,
  deleteOffer,
  getVariantBuybox,
  listProductOffers,
  listSellers,
  listVariants,
  listWarehouses,
  restoreOffer,
  updateOffer,
  updateStock,
  listOffersPage,
  getVariantOfferCounts,
} from './api';
import { ProductOffersDialog } from './product-offers-dialog';

vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api');
  return {
    ...actual,
    createOffer: vi.fn(),
    listVariants: vi.fn(),
    listProductOffers: vi.fn(),
    listOffersPage: vi.fn(),
    getVariantOfferCounts: vi.fn(),
    listSellers: vi.fn(),
    listWarehouses: vi.fn(),
    getVariantBuybox: vi.fn(),
    deleteOffer: vi.fn(),
    restoreOffer: vi.fn(),
    updateOffer: vi.fn(),
    updateStock: vi.fn(),
  };
});

const mockedCreateOffer = vi.mocked(createOffer);

const mockedListVariants = vi.mocked(listVariants);
const mockedListProductOffers = vi.mocked(listProductOffers);
const mockedListOffersPage = vi.mocked(listOffersPage);
const mockedGetVariantOfferCounts = vi.mocked(getVariantOfferCounts);
const mockedListSellers = vi.mocked(listSellers);
const mockedListWarehouses = vi.mocked(listWarehouses);
const mockedGetVariantBuybox = vi.mocked(getVariantBuybox);
const mockedDeleteOffer = vi.mocked(deleteOffer);
const mockedRestoreOffer = vi.mocked(restoreOffer);
const mockedUpdateOffer = vi.mocked(updateOffer);
const mockedUpdateStock = vi.mocked(updateStock);

const sampleProduct: Product = {
  id: 'prod_1',
  categoryId: 'cat_1',
  brandId: null,
  title: { en: 'Organic Tee' },
  description: { en: plainTextToDoc('Comfortable tee') },
  slug: 'organic-tee',
  status: 'active',
  basePriceMinor: '2999',
  currency: 'USD',
  spec: {},
  proposedBySellerId: null,
  taxCode: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const sampleVariant1: Variant = {
  id: 'var_1',
  productId: 'prod_1',
  skuCode: 'TEE-S',
  gtin: '123456789012',
  weightG: 180,
  dims: { length: 250, width: 200, height: 15 },
  comboSignature: 'ot_size:val_s',
  status: 'active',
  position: 0,
  selections: [{ optionTypeId: 'ot_size', optionValueId: 'val_s' }],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const sampleVariant2: Variant = {
  id: 'var_2',
  productId: 'prod_1',
  skuCode: 'TEE-M',
  gtin: '123456789013',
  weightG: 200,
  dims: { length: 250, width: 200, height: 15 },
  comboSignature: 'ot_size:val_m',
  status: 'active',
  position: 1,
  selections: [{ optionTypeId: 'ot_size', optionValueId: 'val_m' }],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const sampleWarehouse: Warehouse = {
  id: 'wh_1',
  sellerId: 'seller_1',
  name: 'Main Fulfillment Center',
  isDefault: true,
  address: {
    line1: '123 Warehouse Way',
    city: 'Seattle',
    state: 'WA',
    postalCode: '98101',
    country: 'US',
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
};

const sampleSeller: SellerWithShop = {
  id: 'seller_1',
  accountId: 'acc_1',
  legalName: 'Acme Apparel LLC',
  type: 'business',
  country: 'US',
  status: 'approved',
  commissionOverrideBps: null,
  reserveBps: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
  shop: {
    id: 'shop_1',
    sellerId: 'seller_1',
    slug: 'acme-apparel',
    displayName: 'Acme Apparel',
    description: 'High quality apparel',
    logoUrl: null,
    bannerUrl: null,
    vacationUntil: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  },
};

const sampleOffer: Offer = {
  id: 'offer_1',
  sellerId: 'seller_1',
  sellerName: 'Acme Apparel',
  shopSlug: 'acme-apparel',
  variantId: 'var_1',
  skuCode: 'TEE-S',
  priceMinor: '2499',
  currency: 'USD',
  salePriceMinor: '1999',
  saleStartsAt: '2026-01-01T00:00:00.000Z',
  saleEndsAt: '2026-12-31T23:59:59.000Z',
  compareAtMinor: null,
  condition: 'new',
  conditionNotes: null,
  handlingDays: 1,
  status: 'active',
  minQty: 1,
  maxQty: 10,
  isBuyboxWinner: true,
  totalOnHand: 50,
  totalAvailable: 45,
  stocks: [
    {
      id: 'stock_1',
      warehouseId: 'wh_1',
      warehouseName: 'Main Fulfillment Center',
      onHand: 50,
      reserved: 5,
      available: 45,
      safetyStock: 5,
      backorder: false,
      restockEta: null,
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
};

const sampleBuybox: Buybox = {
  variantId: 'var_1',
  winningOfferId: 'offer_1',
  winningSellerId: 'seller_1',
  winningSellerName: 'Acme Apparel',
  winningPriceMinor: '1999',
  winningCurrency: 'USD',
  sellerCount: 1,
  minPriceMinor: '1999',
  maxPriceMinor: '1999',
  computedAt: '2026-01-01T00:00:00.000Z',
};

describe('ProductOffersDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedListVariants.mockResolvedValue([sampleVariant1, sampleVariant2]);
    mockedListProductOffers.mockResolvedValue([sampleOffer]);
    mockedGetVariantOfferCounts.mockImplementation(async () => {
      const offers = await mockedListProductOffers('prod_1');
      const counts: Record<string, number> = { var_1: 0, var_2: 0 };
      for (const o of offers) {
        counts[o.variantId] = (counts[o.variantId] ?? 0) + 1;
      }
      return counts;
    });
    mockedListOffersPage.mockImplementation(async (opts) => {
      const allOffers = await mockedListProductOffers('prod_1');
      const matching = allOffers.filter((o) => {
        if (opts.variantId && o.variantId !== opts.variantId) return false;
        if (opts.q && !o.sellerName.toLowerCase().includes(opts.q.toLowerCase())) return false;
        return true;
      });
      return { offers: matching, total: matching.length, nextCursor: undefined };
    });
    mockedListSellers.mockResolvedValue([sampleSeller]);
    mockedListWarehouses.mockResolvedValue([sampleWarehouse]);
    mockedGetVariantBuybox.mockResolvedValue(sampleBuybox);
  });

  afterEach(() => {
    cleanup();
  });

  it('renders dialog with variant tabs, Buybox Winner card, and offers table', async () => {
    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getByText('Offers & Stock')).toBeInTheDocument();
      expect(screen.getByText('TEE-S')).toBeInTheDocument();
      expect(screen.getByText('TEE-M')).toBeInTheDocument();
      expect(screen.getByText('Current Buy-Box Winner')).toBeInTheDocument();
    });
    expect(screen.getAllByText('Acme Apparel').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('$19.99').length).toBeGreaterThanOrEqual(1);
  });

  it('displays empty buybox state when variant has no winner', async () => {
    mockedGetVariantBuybox.mockResolvedValue({
      variantId: 'var_2',
      winningOfferId: null,
      winningSellerId: null,
      winningSellerName: null,
      winningPriceMinor: null,
      winningCurrency: null,
      sellerCount: 0,
      minPriceMinor: null,
      maxPriceMinor: null,
      computedAt: '2026-01-01T00:00:00.000Z',
    });

    renderAdmin(
      <ProductOffersDialog
        open={true}
        onOpenChange={vi.fn()}
        product={sampleProduct}
        initialVariantId="var_2"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('No Buy-Box Winner')).toBeInTheDocument();
      expect(
        screen.getByText('No active in-stock offers are currently competing for this variant.'),
      ).toBeInTheDocument();
    });
  });

  it('switches variant tab when clicked and refetches buybox', async () => {
    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getByText('TEE-S')).toBeInTheDocument();
    });

    const tab2 = screen.getByText('TEE-M');
    fireEvent.click(tab2);

    await waitFor(() => {
      expect(mockedGetVariantBuybox).toHaveBeenCalledWith('var_2');
    });
  });

  it('triggers delete offer with soft-delete undo capability', async () => {
    mockedDeleteOffer.mockResolvedValue(undefined);

    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getAllByText('$19.99').length).toBeGreaterThan(0);
    });

    const deleteBtn = screen.getAllByLabelText('Delete Offer')[0]!;
    fireEvent.click(deleteBtn);

    await waitFor(() => {
      expect(mockedDeleteOffer).toHaveBeenCalledWith('offer_1');
    });
  });

  it('opens Offer Form Modal when Add Offer button is clicked', async () => {
    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getByText('Add Offer')).toBeInTheDocument();
    });

    const createBtn = screen.getByText('Add Offer');
    fireEvent.click(createBtn);

    await waitFor(() => {
      expect(screen.getByText('Create Seller Offer')).toBeInTheDocument();
      expect(screen.getByText('List Price (USD)')).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Seller' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('combobox', { name: 'Seller' }));
    expect(screen.getByRole('option', { name: 'Acme Apparel (3P)' })).toBeInTheDocument();
  });

  it('validates offer form fields inline (e.g. sale price >= price) and blocks submit', async () => {
    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getByText('Add Offer')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Add Offer'));

    await waitFor(() => {
      expect(screen.getByText('Create Seller Offer')).toBeInTheDocument();
    });

    // Enter list price 20.00 and sale price 25.00 (greater than list price)
    const priceInput = screen.getByPlaceholderText('e.g. 29.99');
    fireEvent.change(priceInput, { target: { value: '20.00' } });

    const salePriceInput = screen.getByPlaceholderText('e.g. 24.99 (optional)');
    fireEvent.change(salePriceInput, { target: { value: '25.00' } });

    // Click submit
    const submitBtn = screen.getByRole('button', { name: 'Create Offer' });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(
        screen.getByText('Sale price must be strictly less than list price.'),
      ).toBeInTheDocument();
    });

    expect(mockedCreateOffer).not.toHaveBeenCalled();
  });

  it('validates sale end date must be after sale start date', async () => {
    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getByText('Add Offer')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Add Offer'));

    await waitFor(() => {
      expect(screen.getByText('Create Seller Offer')).toBeInTheDocument();
    });

    // Enter list price
    const priceInput = screen.getByPlaceholderText('e.g. 29.99');
    fireEvent.change(priceInput, { target: { value: '20.00' } });

    // Set invalid sale dates (end before start)
    const startsAtInput = screen.getByLabelText('Sale Starts');
    const endsAtInput = screen.getByLabelText('Sale Ends');
    fireEvent.change(startsAtInput, { target: { value: '2026-12-01T10:00' } });
    fireEvent.change(endsAtInput, { target: { value: '2026-11-01T10:00' } });

    const submitBtn = screen.getByRole('button', { name: 'Create Offer' });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText('Sale end date must be after the start date.')).toBeInTheDocument();
    });

    expect(mockedCreateOffer).not.toHaveBeenCalled();
  });

  it('validates max quantity cannot be less than min quantity', async () => {
    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getByText('Add Offer')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Add Offer'));

    await waitFor(() => {
      expect(screen.getByText('Create Seller Offer')).toBeInTheDocument();
    });

    const priceInput = screen.getByPlaceholderText('e.g. 29.99');
    fireEvent.change(priceInput, { target: { value: '20.00' } });

    const minQtyInput = screen.getByLabelText('Min Order Qty');
    const maxQtyInput = screen.getByLabelText('Max Order Qty (optional)');
    fireEvent.change(minQtyInput, { target: { value: '5' } });
    fireEvent.change(maxQtyInput, { target: { value: '2' } });

    const submitBtn = screen.getByRole('button', { name: 'Create Offer' });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(
        screen.getByText('Maximum quantity cannot be less than minimum quantity.'),
      ).toBeInTheDocument();
    });

    expect(mockedCreateOffer).not.toHaveBeenCalled();
  });

  it('validates warehouse is required when setting initial stock without warehouses', async () => {
    mockedListWarehouses.mockResolvedValueOnce([]);

    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getByText('Add Offer')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Add Offer'));

    await waitFor(() => {
      expect(screen.getByText('Create Seller Offer')).toBeInTheDocument();
    });

    const priceInput = screen.getByPlaceholderText('e.g. 29.99');
    fireEvent.change(priceInput, { target: { value: '20.00' } });

    const initialStockInput = screen.getByLabelText('Initial Stock');
    fireEvent.change(initialStockInput, { target: { value: '15' } });

    const submitBtn = screen.getByRole('button', { name: 'Create Offer' });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(
        screen.getByText('Warehouse is required when setting initial stock.'),
      ).toBeInTheDocument();
    });

    expect(mockedCreateOffer).not.toHaveBeenCalled();
  });

  it('opens Stock Adjust Modal when Adjust Stock button is clicked', async () => {
    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getAllByLabelText('Adjust Stock')[0]).toBeInTheDocument();
    });

    const stockBtn = screen.getAllByLabelText('Adjust Stock')[0]!;
    fireEvent.click(stockBtn);

    await waitFor(() => {
      expect(screen.getByText('Adjust Stock Levels — Acme Apparel')).toBeInTheDocument();
      expect(screen.getByText('Main Fulfillment Center')).toBeInTheDocument();
    });
  });

  it('opens Warehouse Form Modal when New Warehouse button is clicked', async () => {
    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getByText('New Warehouse')).toBeInTheDocument();
    });

    const whBtn = screen.getByText('New Warehouse');
    fireEvent.click(whBtn);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'New Warehouse' })).toBeInTheDocument();
      expect(screen.getByText('Warehouse Name')).toBeInTheDocument();
    });
  });

  it('renders read-only notice when product is archived', async () => {
    const archivedProduct: Product = {
      ...sampleProduct,
      status: 'archived',
    };

    renderAdmin(
      <ProductOffersDialog open={true} onOpenChange={vi.fn()} product={archivedProduct} />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          'This product is archived. Offers and inventory are displayed in read-only mode.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText('Add Offer')).not.toBeInTheDocument();
      expect(screen.queryByText('New Warehouse')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Adjust Stock')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Edit Offer')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Delete Offer')).not.toBeInTheDocument();
    });
  });

  it('renders read-only notice and hides mutations when product is pending review', async () => {
    const pendingProduct: Product = {
      ...sampleProduct,
      status: 'pending',
    };

    renderAdmin(
      <ProductOffersDialog open={true} onOpenChange={vi.fn()} product={pendingProduct} />,
    );

    await waitFor(() => {
      expect(screen.getByText('Pending Review')).toBeInTheDocument();
      expect(
        screen.getByText(
          'This product is awaiting review. Offers and inventory are displayed in read-only mode.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText('Add Offer')).not.toBeInTheDocument();
      expect(screen.queryByText('New Warehouse')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Adjust Stock')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Edit Offer')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Delete Offer')).not.toBeInTheDocument();
    });
  });

  it('displays regular price without sale badge when promotional sale window is expired', async () => {
    const expiredSaleOffer: Offer = {
      ...sampleOffer,
      priceMinor: '2499',
      salePriceMinor: '1999',
      saleStartsAt: '2020-01-01T00:00:00.000Z',
      saleEndsAt: '2020-02-01T00:00:00.000Z',
      isBuyboxWinner: false,
    };
    mockedListProductOffers.mockResolvedValue([expiredSaleOffer]);
    mockedGetVariantBuybox.mockResolvedValue({
      ...sampleBuybox,
      winningPriceMinor: '2499',
      minPriceMinor: '2499',
      maxPriceMinor: '2499',
    });

    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getAllByText('$24.99').length).toBeGreaterThan(0);
    });
    // Sale price ($19.99) and Sale badge should not be present
    expect(screen.queryByText('$19.99')).not.toBeInTheDocument();
    expect(screen.queryByText('Sale')).not.toBeInTheDocument();
  });

  it('displays regular price without sale badge when promotional sale window is in the future', async () => {
    const futureSaleOffer: Offer = {
      ...sampleOffer,
      priceMinor: '2499',
      salePriceMinor: '1999',
      saleStartsAt: '2099-01-01T00:00:00.000Z',
      saleEndsAt: '2099-02-01T00:00:00.000Z',
      isBuyboxWinner: false,
    };
    mockedListProductOffers.mockResolvedValue([futureSaleOffer]);
    mockedGetVariantBuybox.mockResolvedValue({
      ...sampleBuybox,
      winningPriceMinor: '2499',
      minPriceMinor: '2499',
      maxPriceMinor: '2499',
    });

    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getAllByText('$24.99').length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('$19.99')).not.toBeInTheDocument();
    expect(screen.queryByText('Sale')).not.toBeInTheDocument();
  });

  it('submits expectedUpdatedAt optimistic concurrency token when saving offer edits', async () => {
    const updatedOffer: Offer = {
      ...sampleOffer,
      priceMinor: '2999',
    };
    mockedUpdateOffer.mockResolvedValue(updatedOffer);

    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getAllByLabelText('Edit Offer')[0]).toBeInTheDocument();
    });

    const editBtn = screen.getAllByLabelText('Edit Offer')[0]!;
    fireEvent.click(editBtn);

    await waitFor(() => {
      expect(screen.getByText('Edit Offer Listing')).toBeInTheDocument();
    });

    // Change list price
    const priceInput = screen.getByDisplayValue('24.99');
    fireEvent.change(priceInput, { target: { value: '29.99' } });

    // Submit
    const saveBtn = screen.getByRole('button', { name: 'Save Offer' });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(mockedUpdateOffer).toHaveBeenCalledWith(
        'offer_1',
        expect.objectContaining({
          expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
          priceMinor: '2999',
        }),
      );
    });
  });

  it('submits expectedUpdatedAt optimistic concurrency token when saving warehouse stock adjustments', async () => {
    mockedUpdateStock.mockResolvedValue({
      id: 'stock_1',
      warehouseId: 'wh_1',
      warehouseName: 'Main Fulfillment Center',
      onHand: 60,
      reserved: 5,
      available: 55,
      safetyStock: 5,
      backorder: false,
      restockEta: null,
      updatedAt: '2026-01-02T00:00:00.000Z',
    });

    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getAllByLabelText('Adjust Stock')[0]).toBeInTheDocument();
    });

    const stockBtn = screen.getAllByLabelText('Adjust Stock')[0]!;
    fireEvent.click(stockBtn);

    await waitFor(() => {
      expect(screen.getByText('Adjust Stock Levels — Acme Apparel')).toBeInTheDocument();
      expect(screen.getByText('Main Fulfillment Center')).toBeInTheDocument();
    });

    // Change on-hand stock
    const onHandInput = screen.getByDisplayValue('50');
    fireEvent.change(onHandInput, { target: { value: '60' } });

    // Save stock update
    const updateStockBtn = screen.getByRole('button', { name: 'Update Stock' });
    fireEvent.click(updateStockBtn);

    await waitFor(() => {
      expect(mockedUpdateStock).toHaveBeenCalledWith(
        'offer_1',
        'wh_1',
        expect.objectContaining({
          expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
          onHand: 60,
        }),
      );
    });
  });

  it('validates stock adjustment fields inline and blocks update if invalid', async () => {
    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getAllByLabelText('Adjust Stock')[0]).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByLabelText('Adjust Stock')[0]!);

    await waitFor(() => {
      expect(screen.getByDisplayValue('50')).toBeInTheDocument();
    });

    const onHandInput = screen.getByDisplayValue('50');
    fireEvent.change(onHandInput, { target: { value: '' } });

    const updateStockBtn = screen.getByRole('button', { name: 'Update Stock' });
    fireEvent.click(updateStockBtn);

    await waitFor(() => {
      expect(screen.getByText('On-hand units must be a whole number.')).toBeInTheDocument();
    });

    expect(mockedUpdateStock).not.toHaveBeenCalled();
  });

  it('renders responsive structure with pr-12 header, variant tabs, and min-w-[680px] table container', async () => {
    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getByText('Offers & Stock')).toBeInTheDocument();
    });

    const modalHeader = document.querySelector('[class*="pr-12"]');
    expect(modalHeader).toBeInTheDocument();
    await waitFor(() => {
      const minWTable = document.querySelector('.min-w-\\[680px\\]');
      expect(minWTable).toBeInTheDocument();
    });
    const overflowTabs = document.querySelector('.overflow-x-auto');
    expect(overflowTabs).toBeInTheDocument();
  });

  it('renders Backorder Available badge when offer has warehouse stock with backorder enabled', async () => {
    const backorderOffer: Offer = {
      ...sampleOffer,
      stocks: [
        {
          ...sampleOffer.stocks[0]!,
          backorder: true,
        },
      ],
    };
    mockedListProductOffers.mockResolvedValue([backorderOffer]);

    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getAllByText('Backorder Available').length).toBeGreaterThan(0);
    });
  });

  it('preserves the active variant tab when soft-deleting an offer and prevents snap-back to initialVariantId', async () => {
    mockedListVariants.mockResolvedValue([sampleVariant1, sampleVariant2]);
    const offerForVar2: Offer = {
      ...sampleOffer,
      id: 'offer_var2',
      variantId: 'var_2',
      skuCode: 'TEE-M',
    };
    mockedListProductOffers.mockResolvedValue([sampleOffer, offerForVar2]);

    renderAdmin(
      <ProductOffersDialog
        open={true}
        onOpenChange={vi.fn()}
        product={sampleProduct}
        initialVariantId="var_1"
      />,
    );

    const tabVar1 = await screen.findByRole('button', { name: /TEE-S/ });
    const tabVar2 = await screen.findByRole('button', { name: /TEE-M/ });

    // Initial variant is Variant 1
    expect(tabVar1).toHaveClass('bg-primary');
    expect(tabVar2).not.toHaveClass('bg-primary');

    // Click on TEE-M tab (Variant 2)
    fireEvent.click(tabVar2);

    expect(tabVar2).toHaveClass('bg-primary');
    expect(tabVar1).not.toHaveClass('bg-primary');

    // Delete offer on TEE-M
    const deleteBtns = await screen.findAllByLabelText('Delete Offer');
    fireEvent.click(deleteBtns[0]!);

    await waitFor(() => {
      expect(mockedDeleteOffer).toHaveBeenCalledWith('offer_var2');
    });

    // After resync triggered by soft-delete hook, TEE-M tab is STILL active and selected (did NOT snap back to initialVariantId)
    await waitFor(() => {
      expect(tabVar2).toHaveClass('bg-primary');
      expect(tabVar1).not.toHaveClass('bg-primary');
    });
  });

  it('invokes Buybox refresh for live active tab when clicking delayed Undo after switching tabs', async () => {
    mockedListVariants.mockResolvedValue([sampleVariant1, sampleVariant2]);
    const offerForVar2: Offer = {
      ...sampleOffer,
      id: 'offer_var2',
      variantId: 'var_2',
      skuCode: 'TEE-M',
      sellerName: 'Beta Store',
    };
    mockedListProductOffers.mockResolvedValue([sampleOffer, offerForVar2]);
    mockedRestoreOffer.mockResolvedValue(sampleOffer);

    renderAdmin(
      <ProductOffersDialog
        open={true}
        onOpenChange={vi.fn()}
        product={sampleProduct}
        initialVariantId="var_1"
      />,
    );

    const tabVar1 = await screen.findByRole('button', { name: /TEE-S/ });
    const tabVar2 = await screen.findByRole('button', { name: /TEE-M/ });
    expect(tabVar1).toHaveClass('bg-primary');

    // 1. Delete offer on Variant 1 (TEE-S)
    const deleteBtns = await screen.findAllByLabelText('Delete Offer');
    fireEvent.click(deleteBtns[0]!);

    await waitFor(() => {
      expect(mockedDeleteOffer).toHaveBeenCalledWith('offer_1');
    });

    // Undo toast is visible
    const undoBtn = await screen.findByRole('button', { name: 'Undo' });
    expect(undoBtn).toBeInTheDocument();

    // 2. While Undo toast is still countdown-pending, switch to Variant 2 (TEE-M)
    fireEvent.click(tabVar2);
    expect(tabVar2).toHaveClass('bg-primary');

    // Clear mock calls to isolate the delayed Undo resync invocation
    mockedGetVariantBuybox.mockClear();

    // 3. User clicks Undo ~20s later while still viewing Variant 2
    fireEvent.click(undoBtn);

    await waitFor(() => {
      expect(mockedRestoreOffer).toHaveBeenCalledWith('offer_1');
    });

    // 4. resync() must read selectedVariantIdRef.current and refresh Buy-Box for Variant 2 (TEE-M), NOT Variant 1 (TEE-S)
    await waitFor(() => {
      expect(mockedGetVariantBuybox).toHaveBeenCalledWith('var_2');
    });
    expect(mockedGetVariantBuybox).not.toHaveBeenCalledWith('var_1');

    // And active tab remains Variant 2
    expect(tabVar2).toHaveClass('bg-primary');
    expect(tabVar1).not.toHaveClass('bg-primary');
  });

  it('paginates 30 offers at a time and filters by seller search when >30 offers exist', async () => {
    // Generate 45 offers
    const manyOffers: Offer[] = Array.from({ length: 45 }, (_, i) => ({
      ...sampleOffer,
      id: `offer_${i + 1}`,
      sellerName: i === 42 ? 'Nordic Pending Supply' : `Seller ${i + 1}`,
      priceMinor: `${(15 + i) * 100}`,
    }));

    mockedGetVariantOfferCounts.mockResolvedValue({ var_1: 45, var_2: 0 });
    mockedListOffersPage.mockImplementation(async (opts) => {
      if (opts.q) {
        const matches = manyOffers.filter((o) =>
          o.sellerName.toLowerCase().includes(opts.q!.toLowerCase()),
        );
        return { offers: matches, total: matches.length, nextCursor: undefined };
      }
      if (opts.cursor === '30') {
        return { offers: manyOffers.slice(30, 45), total: 45, nextCursor: undefined };
      }
      return { offers: manyOffers.slice(0, 30), total: 45, nextCursor: '30' };
    });

    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getByText('Offers & Stock')).toBeInTheDocument();
    });

    // Should display search bar
    const searchInput = await screen.findByPlaceholderText('Search sellers in offers…');
    expect(searchInput).toBeInTheDocument();

    // Showing 30 of 45 offers
    await waitFor(() => {
      expect(screen.getByText('Showing 30 of 45 offers')).toBeInTheDocument();
    });

    // Load more button exists
    const loadMoreBtn = screen.getByRole('button', { name: 'Load more offers' });
    expect(loadMoreBtn).toBeInTheDocument();

    // Clicking load more shows all 45
    fireEvent.click(loadMoreBtn);
    await waitFor(() => {
      expect(screen.getByText('Showing 45 of 45 offers')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Load more offers' })).not.toBeInTheDocument();
    });

    // Test word-match search
    fireEvent.change(searchInput, { target: { value: 'nordic pending' } });
    await waitFor(
      () => {
        expect(screen.getByText('Showing 1 of 1 offers')).toBeInTheDocument();
        expect(screen.getAllByText('Nordic Pending Supply').length).toBeGreaterThan(0);
      },
      { timeout: 1500 },
    );

    // Clear search
    const clearBtn = screen.getByLabelText('Clear search');
    fireEvent.click(clearBtn);
    expect(searchInput).toHaveValue('');
    await waitFor(
      () => {
        expect(screen.getByText('Showing 30 of 45 offers')).toBeInTheDocument();
      },
      { timeout: 1500 },
    );
  }, 15000);

  it('renders search bar unconditionally even when a variant has fewer than 30 offers', async () => {
    mockedGetVariantOfferCounts.mockResolvedValue({ var_1: 1, var_2: 0 });
    mockedListOffersPage.mockResolvedValue({
      offers: [sampleOffer],
      total: 1,
      nextCursor: undefined,
    });

    renderAdmin(<ProductOffersDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />);

    await waitFor(() => {
      expect(screen.getByText('Offers & Stock')).toBeInTheDocument();
    });

    const searchInput = await screen.findByPlaceholderText('Search sellers in offers…');
    expect(searchInput).toBeInTheDocument();
  });
});
