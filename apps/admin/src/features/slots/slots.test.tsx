import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { adminSlotItemSchema, type AdminSlotItem } from '@shopnetic/contracts';
import { AdminApiError } from '@/features/admin-api/client';
import { getCategory, listCategories, listCategoriesPage } from '@/features/catalog/categories/api';
import {
  listProductMedia,
  listProductsPage,
  uploadFileToPresignedUrl,
} from '@/features/catalog/products/api';
import { renderAdmin } from '@/test/render';
import {
  createSlotItem,
  deleteSlotItem,
  endSlotItemNow,
  listAllSlots,
  listSlots,
  orderSlotItems,
  requestSlotImageUploadUrl,
  updateSlotItem,
} from './api';
import { SlotFormModal } from './slot-form-modal';
import { moved, wholeOrder } from './slot-order';
import { SlotsView, withSaved } from './slots-view';

vi.mock('./api', () => ({
  listSlots: vi.fn(),
  listAllSlots: vi.fn(),
  createSlotItem: vi.fn(),
  updateSlotItem: vi.fn(),
  orderSlotItems: vi.fn(),
  endSlotItemNow: vi.fn(),
  deleteSlotItem: vi.fn(),
  requestSlotImageUploadUrl: vi.fn(),
}));
vi.mock('@/features/catalog/categories/api', () => ({
  getCategory: vi.fn(),
  listCategories: vi.fn(),
  listCategoriesPage: vi.fn(),
}));
vi.mock('@/features/catalog/products/api', () => ({
  listProductsPage: vi.fn(),
  listProductMedia: vi.fn(),
  uploadFileToPresignedUrl: vi.fn(),
}));

const id = (n: number): string => `01a22c12-0000-7000-8000-${String(n).padStart(12, '0')}`;
const item = (n: number, patch: object = {}): AdminSlotItem =>
  adminSlotItemSchema.parse({
    id: id(n),
    slot: 'home_hero',
    title: { en: `Item ${n}` },
    resolvedTitle: { en: `Item ${n}` },
    imageKey: 'slot/a/x.png',
    imageMobileKey: null,
    imageUrl: 'http://x/x.png',
    imageMobileUrl: null,
    colorToken: null,
    panelImageKey: null,
    panelImageUrl: null,
    targetKind: 'url',
    targetCampaignId: null,
    targetCategoryId: null,
    targetProductIds: [],
    targetProducts: [],
    targetUrl: '/c/mugs',
    targetName: null,
    categoryId: null,
    categoryName: null,
    keywords: [],
    startsAt: '2026-12-01T10:00:30.000Z',
    endsAt: null,
    position: n - 1,
    state: 'active',
    visibility: { visible: true, reason: null },
    createdBy: id(900),
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...patch,
  });
const product = (n: number): AdminSlotItem['targetProducts'][number] => ({
  id: id(100 + n),
  title: { en: `Mug ${n}` },
  imageUrl: null,
  canShow: n !== 2,
});
const apiError = (
  code: string,
  status: number,
  errors: { field: string; rule: string; message: string }[] = [],
): AdminApiError => new AdminApiError(code, status, { errors });
const page = (items: AdminSlotItem[], nextCursor: string | null = null) => ({ items, nextCursor });
const names = (): (string | undefined)[] =>
  screen
    .getAllByRole('listitem')
    .map((li) => /Item \d/.exec(li.textContent ?? '')?.[0])
    .filter(Boolean);
const click = (name: string | RegExp): void => {
  fireEvent.click(screen.getByRole('button', { name }));
};
const type = (label: RegExp, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const view = (props: object = {}): void => {
  renderAdmin(<SlotsView locale="en" initialSlot="home_hero" {...props} />);
};
const form = (props: object = {}): { onSaved: ReturnType<typeof vi.fn> } => {
  const onSaved = vi.fn();
  renderAdmin(
    <SlotFormModal slot="home_hero" item={null} onClose={vi.fn()} onSaved={onSaved} {...props} />,
  );
  return { onSaved };
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listSlots).mockResolvedValue(page([item(1), item(2), item(3)]));
  vi.mocked(listAllSlots).mockImplementation(async (_slot, state) =>
    state === 'active' ? [item(1), item(2), item(3)] : [],
  );
  vi.mocked(listProductMedia).mockResolvedValue([]);
});
afterEach(cleanup);

describe('a saved item in the list (RV-40)', () => {
  it('takes its own place; a new one goes where the API sorts it', () => {
    const list = [item(1), item(2), item(3)];
    const renamed = item(2, { targetUrl: '/c/cups' });
    expect(withSaved(list, renamed)).toEqual([item(1), renamed, item(3)]);
    expect(withSaved(list, item(9)).map((i) => i.id)).toEqual([id(1), id(2), id(3), id(9)]);
    const early = item(9, { position: 1, startsAt: '2026-11-01T00:00:00.000Z' });
    expect(withSaved(list, early).map((i) => i.id)).toEqual([id(1), id(9), id(2), id(3)]);
  });
});

describe('slot order', () => {
  it('moves one item', () => {
    expect(moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  });

  it('keeps the places of items of the other tab', () => {
    const all = [item(1), item(2, { state: 'scheduled' }), item(3), item(4)];
    expect(wholeOrder(all, [id(4), id(1), id(3)])).toEqual([id(4), id(2), id(1), id(3)]);
  });
});

describe('slots list (plan/49 CM-T50)', () => {
  it('shows a skeleton, then the items with their reason', async () => {
    vi.mocked(listSlots).mockResolvedValue(
      page([
        item(1),
        item(2, { visibility: { visible: false, reason: 'campaign_ended' } }),
        item(3, {
          visibility: { visible: true, reason: null, showableCount: 2, totalCount: 4 },
        }),
      ]),
    );
    view();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    expect(await screen.findByText('Hidden: the campaign has ended')).toBeInTheDocument();
    expect(screen.getByText('2 of 4 products can be shown')).toBeInTheDocument();
    expect(screen.getByText('Shown')).toBeInTheDocument();
  });

  it('asks again per slot and state, and says when a list is empty', async () => {
    view();
    await screen.findByText('Item 1');
    vi.mocked(listSlots).mockResolvedValue(page([]));
    fireEvent.click(screen.getByRole('tab', { name: 'Search Featured' }));
    expect(screen.queryByText('Item 1')).not.toBeInTheDocument();
    expect(await screen.findByText(/Nothing here right now/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Ended' }));
    expect(await screen.findByText('Nothing has ended yet.')).toBeInTheDocument();
    expect(vi.mocked(listSlots)).toHaveBeenLastCalledWith({
      slot: 'search_featured',
      state: 'ended',
      cursor: undefined,
    });
  });

  it('tells a server error from being offline, and retries', async () => {
    vi.mocked(listSlots).mockRejectedValueOnce(apiError('INTERNAL', 500));
    view();
    const retry = await screen.findByRole('button', { name: /try again|retry/i });
    expect(screen.queryByText(/You're offline/)).not.toBeInTheDocument();
    vi.mocked(listSlots).mockRejectedValueOnce(apiError('OFFLINE', 0));
    fireEvent.click(retry);
    expect(await screen.findByText(/You're offline/)).toBeInTheDocument();
    click(/try again|retry/i);
    expect(await screen.findByText('Item 1')).toBeInTheDocument();
  });

  it('moves with the arrow buttons and sends the whole order', async () => {
    vi.mocked(orderSlotItems).mockResolvedValue({ ordered: 3 });
    view();
    await screen.findByText('Item 1');
    expect(screen.getByRole('button', { name: 'Move Item 1 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Item 3 down' })).toBeDisabled();
    click('Move Item 1 down');
    click('Move Item 1 down');
    await waitFor(() => expect(orderSlotItems).toHaveBeenCalledTimes(1));
    expect(orderSlotItems).toHaveBeenCalledWith('home_hero', [id(2), id(1), id(3)]);
    expect(names()).toEqual(['Item 2', 'Item 1', 'Item 3']);
  });

  it('puts the order back when it was changed meanwhile', async () => {
    vi.mocked(orderSlotItems).mockRejectedValue(apiError('CONFLICT', 409));
    view();
    await screen.findByText('Item 1');
    const rows = screen.getAllByRole('listitem');
    const [first, last] = [rows[0], rows[2]];
    if (!first || !last) throw new Error('no rows');
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(last, { dataTransfer });
    fireEvent.dragOver(first, { dataTransfer });
    fireEvent.drop(first, { dataTransfer });
    expect(await screen.findByText(/changed meanwhile/)).toBeInTheDocument();
    expect(orderSlotItems).toHaveBeenCalledWith('home_hero', [id(3), id(1), id(2)]);
    await waitFor(() => expect(names()).toEqual(['Item 1', 'Item 2', 'Item 3']));
  });

  it('has no order for banners and Featured rows', async () => {
    view({ initialSlot: 'category_banner' });
    await screen.findByText('Item 1');
    expect(screen.queryByRole('button', { name: /Move/ })).not.toBeInTheDocument();
  });

  it('ends a running item and deletes a scheduled one, once per double click', async () => {
    vi.mocked(endSlotItemNow).mockResolvedValue(item(1));
    vi.mocked(deleteSlotItem).mockResolvedValue({ id: id(4) });
    view();
    await screen.findByText('Item 1');
    const endNow = screen.getAllByRole('button', { name: 'End now' })[0];
    if (!endNow) throw new Error('no button');
    fireEvent.click(endNow);
    const confirm = within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'End now',
    });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByText('Item 1')).not.toBeInTheDocument());
    expect(endSlotItemNow).toHaveBeenCalledTimes(1);

    vi.mocked(listSlots).mockResolvedValue(page([item(4, { state: 'scheduled' })]));
    fireEvent.click(screen.getByRole('tab', { name: 'Scheduled' }));
    await screen.findByText('Item 4');
    expect(screen.queryByRole('button', { name: 'End now' })).not.toBeInTheDocument();
    click('Delete');
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }),
    );
    await waitFor(() => expect(deleteSlotItem).toHaveBeenCalledWith(id(4)));
  });

  it('opens the banner of a category, or a new one for it', async () => {
    vi.mocked(getCategory).mockResolvedValue({
      id: id(50),
      slug: 'mugs',
      name: { en: 'Mugs' },
    } as never);
    vi.mocked(listAllSlots).mockResolvedValue([]);
    view({ initialSlot: 'category_banner', bannerCategoryId: id(50) });
    const dialog = await screen.findByRole('dialog', { name: /New item: Category banners/ });
    expect(within(dialog).getByText('Mugs')).toBeInTheDocument();
    cleanup();

    vi.mocked(listAllSlots).mockResolvedValue([
      item(7, { slot: 'category_banner', categoryId: id(50), categoryName: { en: 'Mugs' } }),
    ]);
    view({ initialSlot: 'category_banner', bannerCategoryId: id(50) });
    expect(
      await screen.findByRole('dialog', { name: /Edit item: Category banners/ }),
    ).toBeInTheDocument();
  });
});

describe('slot form (plan/49 CM-T50)', () => {
  const file = new File(['x'], 'hero.png', { type: 'image/png' });
  const upload = (): void => {
    const input = document.querySelector('input[type="file"]');
    if (!input) throw new Error('no file input');
    fireEvent.change(input, { target: { files: [file] } });
  };
  beforeEach(() => {
    // jsdom loads no images: answer with the size of a valid banner.
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 1200;
        naturalHeight = 375;
        onload: (() => void) | null = null;
        set src(_: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const fill = async (): Promise<void> => {
    fireEvent.keyDown(screen.getByLabelText(/Points to/), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: 'Link in the shop' }));
    type(/^Link/, '/c/mugs');
    type(/^Title/, 'Mug week');
  };

  it('asks for a panel picture once a colour is chosen, and sends both (plan/54 SR-T10)', async () => {
    const edited = item(1, { panelImageKey: 'slot/a/p.png', colorToken: 'tech' });
    form({ item: edited });
    expect(screen.getByLabelText('Panel colour')).toHaveTextContent('Blue');
    fireEvent.keyDown(screen.getByLabelText('Panel colour'), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: 'Orange' }));
    click('Save');
    await waitFor(() =>
      expect(updateSlotItem).toHaveBeenCalledWith(
        id(1),
        expect.objectContaining({ colorToken: 'sport', panelImageKey: 'slot/a/p.png' }),
      ),
    );
    cleanup();

    vi.mocked(updateSlotItem).mockClear();
    form({ item: item(2) });
    fireEvent.keyDown(screen.getByLabelText('Panel colour'), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: 'Pink' }));
    click('Save');
    expect(await screen.findByText(/Upload a panel picture/)).toBeInTheDocument();
    expect(updateSlotItem).not.toHaveBeenCalled();
  });

  it('marks missing fields and sends nothing', async () => {
    form();
    await fill();
    type(/^Link/, 'https://evil.com');
    click('Save');
    expect(await screen.findByText(/Enter a path in the shop/)).toBeInTheDocument();
    expect(screen.getByText('Upload an image.')).toBeInTheDocument();
    expect(createSlotItem).not.toHaveBeenCalled();
  });

  it('keeps the other inputs after a failed upload, then saves once', async () => {
    const { onSaved } = form();
    await fill();
    vi.mocked(requestSlotImageUploadUrl).mockRejectedValueOnce(apiError('INTERNAL', 500));
    upload();
    expect(await screen.findByText(/upload failed|could not upload/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Title/)).toHaveValue('Mug week');
    expect(screen.getByLabelText(/^Link/)).toHaveValue('/c/mugs');

    vi.mocked(requestSlotImageUploadUrl).mockResolvedValue({
      uploadUrl: 'http://x/up',
      fileKey: 'slot/a/new.png',
      publicUrl: 'http://x/new.png',
    } as never);
    vi.mocked(uploadFileToPresignedUrl).mockResolvedValue(undefined);
    upload();
    expect(await screen.findByRole('img')).toHaveAttribute('src', 'blob:x');
    vi.mocked(createSlotItem).mockResolvedValue(item(9));
    click('Save');
    click(/Save|Saving/);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(createSlotItem).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createSlotItem).mock.calls[0]?.[0]).toMatchObject({
      slot: 'home_hero',
      targetKind: 'url',
      targetUrl: '/c/mugs',
      title: { en: 'Mug week' },
      imageKey: 'slot/a/new.png',
      endsAt: null,
    });
  });

  it('names the items in the way and stays open', async () => {
    const { onSaved } = form({ item: item(1) });
    vi.mocked(updateSlotItem).mockRejectedValue(
      apiError('SLOT_FULL', 409, [
        { field: 'slot', rule: 'in_the_way', message: 'Winter sale' },
        { field: 'slot', rule: 'in_the_way', message: 'Mugs' },
      ]),
    );
    type(/^Title/, 'New title');
    click('Save');
    expect(await screen.findByText(/In the way: Winter sale, Mugs\./)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Title/)).toHaveValue('New title');
    expect(onSaved).not.toHaveBeenCalled();
    // The stored start keeps its seconds, and the version goes along.
    expect(vi.mocked(updateSlotItem).mock.calls[0]).toEqual([
      id(1),
      expect.objectContaining({
        startsAt: '2026-12-01T10:00:30.000Z',
        expectedUpdatedAt: '2026-12-01T00:00:00.000Z',
      }),
    ]);
  });

  it('puts an API field error on its field', async () => {
    form({ item: item(1) });
    vi.mocked(updateSlotItem).mockRejectedValue(
      apiError('VALIDATION_ERROR', 422, [
        { field: 'imageKey', rule: 'banner_too_small', message: 'x' },
      ]),
    );
    type(/^Title/, 'New title');
    click('Save');
    expect(
      await screen.findByText('The image must be at least 1200 × 375 px.'),
    ).toBeInTheDocument();
  });

  it('makes a home panel for a top-level department with its best sellers (plan/54 SR-T11)', async () => {
    const category = (n: number, name: string, parentId: string | null) => ({
      id: id(300 + n),
      parentId,
      slug: name.toLowerCase(),
      name: { en: name },
    });
    vi.mocked(listCategories).mockResolvedValue([
      category(1, 'Kitchen', null),
      category(2, 'Mugs', id(301)),
      category(3, 'Fashion', null),
    ] as never);
    const { onSaved } = form({ slot: 'home_aisle' });
    click('Save');
    expect(await screen.findByText('Choose a top-level department.')).toBeInTheDocument();
    expect(createSlotItem).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText(/^Department/, { selector: 'button, input' }));
    fireEvent.click(await screen.findByRole('option', { name: /Kitchen/ }));
    expect(screen.queryByRole('option', { name: /Mugs/ })).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Headline/), { target: { value: 'Bright tools' } });
    fireEvent.keyDown(screen.getByLabelText(/^Products on the panel/), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: 'Best sellers of the department' }));
    vi.mocked(createSlotItem).mockResolvedValue(item(9));
    fireEvent.click(screen.getByRole('button', { name: 'Save', hidden: true }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(vi.mocked(createSlotItem).mock.calls[0]?.[0]).toMatchObject({
      slot: 'home_aisle',
      targetKind: 'category',
      categoryId: id(301),
      targetCategoryId: id(301),
      targetProductIds: [],
      title: { en: 'Bright tools' },
    });
  });

  it('orders and removes picked products, and stops at the limit', async () => {
    const featured = {
      slot: 'search_featured',
      imageKey: null,
      imageUrl: null,
      targetKind: 'products',
      targetUrl: null,
      keywords: ['mug'],
    };
    vi.mocked(listProductsPage).mockResolvedValue({
      products: [1, 2, 3, 4, 5].map((n) => ({
        id: id(100 + n),
        title: { en: `Mug ${n}` },
        slug: `mug-${n}`,
      })),
    } as never);
    const products = [product(1), product(2), product(3)];
    form({
      slot: 'search_featured',
      item: item(1, {
        ...featured,
        targetProducts: products,
        targetProductIds: products.map((p) => p.id),
      }),
    });
    expect(screen.getByText('Cannot be shown now')).toBeInTheDocument();
    click('Move Mug 3 up');
    fireEvent.click(screen.getByLabelText(/^Products/, { selector: 'button, input' }));
    fireEvent.click(await screen.findByRole('option', { name: /Mug 4/ }));
    const list = (): (string | null)[] =>
      within(screen.getByRole('list', { name: 'Products' }))
        .getAllByRole('listitem')
        .map((li) => /Mug \d/.exec(li.textContent ?? '')?.[0] ?? null);
    await waitFor(() => expect(list()).toEqual(['Mug 1', 'Mug 3', 'Mug 2', 'Mug 4']));
    const fifth = screen.queryByRole('option', { name: /Mug 5/ });
    if (fifth) fireEvent.click(fifth);
    expect(list()).toHaveLength(4);
    vi.mocked(updateSlotItem).mockResolvedValue(item(1));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Mug 1', hidden: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Save', hidden: true }));
    await waitFor(() =>
      expect(vi.mocked(updateSlotItem).mock.calls[0]?.[1].targetProductIds).toEqual([
        id(103),
        id(102),
        id(104),
      ]),
    );
  });

  it('only shows an ended item', () => {
    form({ item: item(1, { state: 'ended', endsAt: '2026-12-02T00:00:00.000Z' }) });
    expect(screen.getByLabelText(/^Title/)).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(listCategoriesPage).not.toHaveBeenCalled();
  });
});
