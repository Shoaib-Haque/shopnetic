import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { notify } from '@shopnetic/ui';
import {
  plainTextToDoc,
  type CategoryOption,
  type OptionType,
  type Product,
  type ProductOption,
} from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { AdminApiError } from '@/features/admin-api/client';
import { listCategoryOptions } from '@/features/catalog/categories/api';
import { listOptionTypesPage } from '@/features/catalog/option-types/api';
import { listValueSets } from '@/features/catalog/value-sets/api';
import {
  deleteProductOption,
  listProductOptions,
  putProductOption,
  setProductOptionValues,
} from './api';
import { ProductOptionsDialog } from './product-options-dialog';

vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api');
  return {
    ...actual,
    listProductOptions: vi.fn(),
    putProductOption: vi.fn(),
    setProductOptionValues: vi.fn(),
    deleteProductOption: vi.fn(),
  };
});

vi.mock('@/features/catalog/categories/api', () => ({
  listCategoryOptions: vi.fn(),
}));

vi.mock('@/features/catalog/option-types/api', () => ({
  listOptionTypesPage: vi.fn(),
}));

vi.mock('@/features/catalog/value-sets/api', () => ({
  listValueSets: vi.fn(),
}));

const mockedListProductOptions = vi.mocked(listProductOptions);
const mockedPutProductOption = vi.mocked(putProductOption);
const mockedSetProductOptionValues = vi.mocked(setProductOptionValues);
const mockedDeleteProductOption = vi.mocked(deleteProductOption);
const mockedListCategoryOptions = vi.mocked(listCategoryOptions);
const mockedListOptionTypesPage = vi.mocked(listOptionTypesPage);
const mockedListValueSets = vi.mocked(listValueSets);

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

const sizeOptionType: OptionType = {
  id: 'ot_size',
  code: 'size',
  name: { en: 'Size' },
  dataType: 'select',
  hasSwatch: false,
  status: 'active',
  archived: false,
  values: [
    {
      id: 'val_s',
      optionTypeId: 'ot_size',
      code: 's',
      label: { en: 'Small' },
      swatchHex: null,
      swatchImageKey: null,
      position: 0,
      status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'val_m',
      optionTypeId: 'ot_size',
      code: 'm',
      label: { en: 'Medium' },
      swatchHex: null,
      swatchImageKey: null,
      position: 1,
      status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const colorOptionType: OptionType = {
  id: 'ot_color',
  code: 'color',
  name: { en: 'Color' },
  dataType: 'swatch',
  hasSwatch: true,
  status: 'active',
  archived: false,
  values: [
    {
      id: 'val_blk',
      optionTypeId: 'ot_color',
      code: 'blk',
      label: { en: 'Black' },
      swatchHex: '#000000',
      swatchImageKey: null,
      position: 0,
      status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const categoryOptions: CategoryOption[] = [
  {
    categoryId: 'cat_1',
    optionTypeId: 'ot_size',
    optionTypeCode: 'size',
    applicability: 'required',
    isVariantAxis: true,
    valueSource: 'open',
    valueSetId: null,
    priceImpact: false,
    position: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    categoryId: 'cat_1',
    optionTypeId: 'ot_color',
    optionTypeCode: 'color',
    applicability: 'optional',
    isVariantAxis: true,
    valueSource: 'open',
    valueSetId: null,
    priceImpact: false,
    position: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const sampleProductOption: ProductOption = {
  productId: 'prod_1',
  optionTypeId: 'ot_size',
  optionTypeCode: 'size',
  position: 0,
  requiredValueId: null,
  values: [
    { optionValueId: 'val_s', code: 's', position: 0 },
    { optionValueId: 'val_m', code: 'm', position: 1 },
  ],
};

describe('ProductOptionsDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedListProductOptions.mockResolvedValue([sampleProductOption]);
    mockedListCategoryOptions.mockResolvedValue(categoryOptions);
    mockedListOptionTypesPage.mockResolvedValue({
      optionTypes: [sizeOptionType, colorOptionType],
      nextCursor: undefined,
    });
    mockedListValueSets.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  it('renders configured product options and labels correctly', async () => {
    renderAdmin(
      <ProductOptionsDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />,
    );

    await waitFor(() => {
      expect(screen.getByText('Product Options & Attributes')).toBeInTheDocument();
      expect(screen.getAllByText('Size')[0]).toBeInTheDocument();
      expect(screen.getAllByText('/size')[0]).toBeInTheDocument();
    });

    expect(screen.getAllByText('Variant Axis')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Required by Category')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Select Values (2)')[0]).toBeInTheDocument();
  });

  it('adds an available category option to the product', async () => {
    mockedPutProductOption.mockResolvedValue({
      productId: 'prod_1',
      optionTypeId: 'ot_color',
      optionTypeCode: 'color',
      position: 1,
      requiredValueId: null,
      values: [],
    });

    renderAdmin(
      <ProductOptionsDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Select an option axis…' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('combobox', { name: 'Select an option axis…' }));
    fireEvent.click(screen.getByRole('option', { name: /Color/ }));

    const addBtn = screen.getByRole('button', { name: 'Add Option Axis' });
    expect(addBtn).toBeEnabled();
    fireEvent.click(addBtn);

    await waitFor(() => {
      expect(mockedPutProductOption).toHaveBeenCalledWith('prod_1', 'ot_color', { position: 1 });
      expect(screen.getAllByText('Color')[0]).toBeInTheDocument();
    });
  });

  it('opens value select modal and saves selected values', async () => {
    mockedSetProductOptionValues.mockResolvedValue({
      ...sampleProductOption,
      values: [{ optionValueId: 'val_s', code: 's', position: 0 }],
    });

    renderAdmin(
      <ProductOptionsDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />,
    );

    await waitFor(() => {
      expect(screen.getByText('Select Values (2)')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Select Values (2)'));

    await waitFor(() => {
      expect(screen.getByText('Select Offered Values')).toBeInTheDocument();
      expect(screen.getAllByText('Small').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Medium').length).toBeGreaterThanOrEqual(1);
    });

    // Deselect Medium
    fireEvent.click(screen.getByRole('checkbox', { name: 'Medium' }));

    // Click Save Values
    fireEvent.click(screen.getByRole('button', { name: 'Save Values' }));

    await waitFor(() => {
      expect(mockedSetProductOptionValues).toHaveBeenCalledWith('prod_1', 'ot_size', {
        values: [{ optionValueId: 'val_s', position: 0 }],
      });
    });
  });

  it('filters option values by search query in ValueSelectModal', async () => {
    renderAdmin(
      <ProductOptionsDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />,
    );

    await waitFor(() => {
      expect(screen.getByText('Select Values (2)')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Select Values (2)'));

    await waitFor(() => {
      expect(screen.getByText('Select Offered Values')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Search values…')).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText('Search values…');
    fireEvent.change(searchInput, { target: { value: 'Small' } });

    expect(screen.getByRole('checkbox', { name: 'Small' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Medium' })).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'NonExistent' } });
    expect(screen.getByText('No values match your search.')).toBeInTheDocument();
  });

  it('updates requiredValueId when single value is selected', async () => {
    mockedPutProductOption.mockResolvedValue({
      ...sampleProductOption,
      requiredValueId: 'val_s',
    });

    renderAdmin(
      <ProductOptionsDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />,
    );

    await waitFor(() => {
      const skipTrigger = screen.getAllByRole('combobox', {
        name: 'Single Value (Skip Picker)',
      })[0]!;
      expect(skipTrigger).toBeInTheDocument();
      expect(skipTrigger.className).toContain('min-w-0');
      expect(skipTrigger.className).toContain('flex-1');
    });

    fireEvent.click(screen.getAllByRole('combobox', { name: 'Single Value (Skip Picker)' })[0]!);
    fireEvent.click(screen.getByRole('option', { name: 'Only Small (Skip picker)' }));

    await waitFor(() => {
      expect(mockedPutProductOption).toHaveBeenCalledWith('prod_1', 'ot_size', {
        requiredValueId: 'val_s',
      });
    });
  });

  it('removes option from product without dismissing unrelated undo toasts', async () => {
    mockedDeleteProductOption.mockResolvedValue(undefined);
    const dismissSpy = vi.spyOn(notify, 'dismissUndo');

    renderAdmin(
      <ProductOptionsDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />,
    );

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Remove option' })[0]).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByRole('button', { name: 'Remove option' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Option' }));

    await waitFor(() => {
      expect(mockedDeleteProductOption).toHaveBeenCalledWith('prod_1', 'ot_size');
      expect(dismissSpy).not.toHaveBeenCalled();
      expect(screen.queryByText('/size')).not.toBeInTheDocument();
    });
  });

  it('shows friendly in-use conflict error when variants use the option', async () => {
    mockedDeleteProductOption.mockRejectedValue(new AdminApiError('CONFLICT', 409));

    renderAdmin(
      <ProductOptionsDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />,
    );

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Remove option' })[0]).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByRole('button', { name: 'Remove option' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Option' }));

    await waitFor(() => {
      expect(
        screen.getByText(
          'Cannot remove this option because existing variants are currently using it. Delete those variants first.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText('Remove option from product?')).not.toBeInTheDocument();
    });
  });

  it('calls onManageVariants when Proceed to Variants button is clicked', async () => {
    const onManageVariants = vi.fn();
    const onOpenChange = vi.fn();

    renderAdmin(
      <ProductOptionsDialog
        open={true}
        onOpenChange={onOpenChange}
        product={sampleProduct}
        onManageVariants={onManageVariants}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Manage Variants →' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Manage Variants →' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onManageVariants).toHaveBeenCalledWith(sampleProduct);
  });

  it('resolves archived option type name from optionTypeName and renders responsive structure', async () => {
    const archivedPo: ProductOption = {
      productId: 'prod_1',
      optionTypeId: 'ot_archived_fabric',
      optionTypeCode: 'fabric',
      optionTypeName: { en: 'Fabric' },
      position: 0,
      requiredValueId: null,
      values: [{ optionValueId: 'val_cotton', code: 'cotton', position: 0 }],
    };
    mockedListProductOptions.mockResolvedValue([archivedPo]);
    mockedListOptionTypesPage.mockResolvedValue({
      optionTypes: [],
      nextCursor: undefined,
    });
    mockedListCategoryOptions.mockResolvedValue([]);

    renderAdmin(
      <ProductOptionsDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Fabric (Archived)')[0]).toBeInTheDocument();
      expect(screen.getAllByText('/fabric')[0]).toBeInTheDocument();
    });

    const modalHeader = document.querySelector('[class*="pr-10"]');
    expect(modalHeader).toBeInTheDocument();
    const minWTable = document.querySelector('.min-w-\\[640px\\]');
    expect(minWTable).toBeInTheDocument();
  });

  it('renders swatch hex color circle for swatch option values in offered values pills', async () => {
    const swatchPo: ProductOption = {
      productId: 'prod_1',
      optionTypeId: 'ot_color',
      optionTypeCode: 'color',
      position: 0,
      requiredValueId: null,
      values: [{ optionValueId: 'val_blk', code: 'blk', position: 0 }],
    };
    mockedListProductOptions.mockResolvedValue([swatchPo]);

    renderAdmin(
      <ProductOptionsDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Black')[0]).toBeInTheDocument();
    });

    const swatchCircle = document.querySelector('span[title="#000000"]');
    expect(swatchCircle).toBeInTheDocument();
  });

  it('shows warning banner when a required category option has 0 values selected', async () => {
    const emptyRequiredPo: ProductOption = {
      productId: 'prod_1',
      optionTypeId: 'ot_size',
      optionTypeCode: 'size',
      position: 0,
      requiredValueId: null,
      values: [],
    };
    mockedListProductOptions.mockResolvedValue([emptyRequiredPo]);

    renderAdmin(
      <ProductOptionsDialog open={true} onOpenChange={vi.fn()} product={sampleProduct} />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Required category axis “Size” has no values selected/i),
      ).toBeInTheDocument();
      expect(screen.getAllByText('No values selected (Required)')[0]).toBeInTheDocument();
    });
  });

  it('renders view-only mode for archived product', async () => {
    const archivedProd = { ...sampleProduct, status: 'archived' as const };
    renderAdmin(<ProductOptionsDialog open={true} onOpenChange={vi.fn()} product={archivedProd} />);

    await waitFor(() => {
      expect(
        screen.getByText(/Options and attributes are displayed in read-only mode/i),
      ).toBeInTheDocument();
    });

    // Add option toolbar, remove button, and Actions header should not be present
    expect(
      screen.queryByRole('combobox', { name: 'Select an option axis…' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove option' })).not.toBeInTheDocument();
    expect(screen.queryByText('Select Values (2)')).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).not.toBeInTheDocument();
  });

  it('renders view-only mode for pending review product', async () => {
    const pendingProd = { ...sampleProduct, status: 'pending' as const };
    renderAdmin(<ProductOptionsDialog open={true} onOpenChange={vi.fn()} product={pendingProd} />);

    await waitFor(() => {
      expect(screen.getByText('Pending Review')).toBeInTheDocument();
      expect(
        screen.getByText(
          'This product is awaiting review. Options and attributes are displayed in read-only mode.',
        ),
      ).toBeInTheDocument();
    });

    expect(
      screen.queryByRole('combobox', { name: 'Select an option axis…' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove option' })).not.toBeInTheDocument();
    expect(screen.queryByText('Select Values (2)')).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).not.toBeInTheDocument();
  });
});
