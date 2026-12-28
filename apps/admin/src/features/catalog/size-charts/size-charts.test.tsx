import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { SizeChart } from '@shopnetic/contracts';
import { AdminApiError } from '@/features/admin-api/client';
import { listCategoriesPage } from '@/features/catalog/categories/api';
import { renderAdmin } from '@/test/render';
import {
  createSizeChart,
  deleteSizeChart,
  getSizeChart,
  listSizeCharts,
  restoreSizeChart,
  updateSizeChart,
} from './api';
import { SizeChartFormModal } from './size-chart-form-modal';
import { SizeChartList } from './size-chart-list';

vi.mock('./api', () => ({
  listSizeCharts: vi.fn(),
  getSizeChart: vi.fn(),
  createSizeChart: vi.fn(),
  updateSizeChart: vi.fn(),
  deleteSizeChart: vi.fn(),
  restoreSizeChart: vi.fn(),
}));
vi.mock('@/features/catalog/categories/api', () => ({ listCategoriesPage: vi.fn() }));
vi.mock('@/features/catalog/brands/api', () => ({ listBrandsPage: vi.fn() }));
let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/en/x/catalog/size-tables',
  useSearchParams: () => search,
}));

const id = (n: number): string => `01a22c12-0000-7000-8000-${String(n).padStart(12, '0')}`;
const chart = (n: number, patch: Partial<SizeChart> = {}): SizeChart => ({
  id: id(n),
  categoryId: id(50),
  categoryName: { en: 'Fashion' },
  brandId: null,
  brandName: null,
  title: { en: `Tops ${n}` },
  unit: 'in',
  table: {
    columns: [
      { label: { en: 'Size', bn: 'Map' }, isMeasure: false },
      { label: { en: 'Chest' }, isMeasure: true },
    ],
    rows: [
      ['S', '35-38'],
      ['M', '38-41'],
    ],
  },
  deletedAt: null,
  createdAt: '2026-12-28T00:00:00.000Z',
  updatedAt: '2026-12-28T00:00:00.000Z',
  ...patch,
});
const onSaved = vi.fn();
const onConflict = vi.fn();
const form = (value: SizeChart | null = null) =>
  renderAdmin(
    <SizeChartFormModal
      chart={value}
      onClose={vi.fn()}
      onSaved={onSaved}
      onConflict={onConflict}
    />,
  );
const type = (label: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const click = (name: string): void => {
  fireEvent.click(screen.getByRole('button', { name }));
};
const menuItem = async (row: number, name: string): Promise<void> => {
  const trigger = screen.getAllByRole('button', { name: 'More actions' })[row];
  if (!trigger) throw new Error('no menu');
  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
};

beforeEach(() => {
  search = new URLSearchParams();
  vi.clearAllMocks();
  vi.mocked(listSizeCharts).mockResolvedValue([
    chart(1),
    chart(2, { brandId: id(60), brandName: 'Acme' }),
  ]);
});
afterEach(cleanup);

describe('size table form (plan/54 SR-T22)', () => {
  it('starts from clothing, asks for a category, and saves the table', async () => {
    vi.mocked(listCategoriesPage).mockResolvedValue({
      categories: [{ id: id(50), slug: 'fashion', name: { en: 'Fashion' } }],
    } as never);
    vi.mocked(createSizeChart).mockResolvedValue(chart(1));
    form();
    click('Save');
    expect(await screen.findByText('Choose a category.')).toBeInTheDocument();
    expect(createSizeChart).not.toHaveBeenCalled();

    const [choose] = screen.getAllByRole('button', { name: /Choose/ });
    if (!choose) throw new Error('no picker');
    fireEvent.click(choose);
    fireEvent.click(await screen.findByRole('option', { name: /Fashion/ }));
    click('Shoes');
    click('Save');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(createSizeChart).toHaveBeenCalledWith(
      expect.objectContaining({
        categoryId: id(50),
        brandId: null,
        title: { en: 'Shoe sizes' },
        unit: 'cm',
      }),
    );
  });

  it('marks the wrong cell and sends nothing', async () => {
    form(chart(1));
    type('Chest, row 2', 'wide');
    click('Save');
    expect(await screen.findByText(/Measurements must be a number or a range/)).toBeInTheDocument();
    expect(screen.getByLabelText('Chest, row 2')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Chest, row 2')).toHaveClass('border-destructive');
    expect(screen.getByLabelText('Chest, row 1')).not.toHaveClass('border-destructive');
    expect(screen.getByLabelText('Chest, row 1')).toHaveAttribute('aria-invalid', 'false');
    expect(updateSizeChart).not.toHaveBeenCalled();
  });

  it('adds and removes sizes and columns, and keeps other languages of a name', async () => {
    vi.mocked(updateSizeChart).mockResolvedValue(chart(1));
    form(chart(1));
    click('Add size');
    type('Size, row 3', 'L');
    type('Chest, row 3', '41-44');
    click('Remove row 1');
    click('Add column');
    type('Name of column 3', 'EU');
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Measurement' })[1] as HTMLElement);
    type('EU, row 1', '48');
    click('Remove column Chest');
    click('Save');
    await waitFor(() => expect(updateSizeChart).toHaveBeenCalled());
    expect(vi.mocked(updateSizeChart).mock.calls[0]?.[1]).toEqual({
      title: { en: 'Tops 1' },
      unit: 'in',
      expectedUpdatedAt: '2026-12-28T00:00:00.000Z',
      table: {
        columns: [
          { label: { en: 'Size', bn: 'Map' }, isMeasure: false },
          { label: { en: 'EU' }, isMeasure: false },
        ],
        rows: [
          ['M', '48'],
          ['L', ''],
        ],
      },
    });
  });

  it('explains a taken place, being offline, and a change by someone else', async () => {
    form(chart(1));
    for (const [code, status, text] of [
      ['SIZE_CHART_EXISTS', 409, /already a size table/],
      ['OFFLINE', 0, /offline|connection/i],
      ['INTERNAL', 500, /went wrong|try again/i],
    ] as const) {
      vi.mocked(updateSizeChart).mockRejectedValueOnce(new AdminApiError(code, status));
      click('Save');
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
    vi.mocked(updateSizeChart).mockRejectedValueOnce(new AdminApiError('CONFLICT', 409));
    click('Save');
    await waitFor(() => expect(onConflict).toHaveBeenCalled());
  });

  it('sends one request for a double press', async () => {
    vi.mocked(updateSizeChart).mockReturnValue(new Promise(() => undefined));
    form(chart(1));
    const save = screen.getByRole('button', { name: 'Save' });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(updateSizeChart).toHaveBeenCalledTimes(1));
  });
});

describe('size table list', () => {
  it('lists tables, searches by every word, and names the brand', async () => {
    renderAdmin(<SizeChartList />);
    expect(await screen.findByText('Tops 1')).toBeInTheDocument();
    expect(screen.getByText('All brands')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search size tables…'), {
      target: { value: 'acme tops' },
    });
    expect(screen.queryByText('Tops 1')).not.toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
  });

  it('archives with undo, and restores after a question', async () => {
    vi.mocked(deleteSizeChart).mockResolvedValue(undefined);
    renderAdmin(<SizeChartList />);
    await screen.findByText('Tops 1');
    vi.mocked(listSizeCharts).mockResolvedValue([chart(2)]);
    await menuItem(0, 'Delete');
    await waitFor(() => expect(screen.queryByText('Tops 1')).not.toBeInTheDocument());
    expect(deleteSizeChart).toHaveBeenCalledWith(id(1));

    vi.mocked(restoreSizeChart).mockResolvedValue(chart(1));
    vi.mocked(listSizeCharts).mockResolvedValue([chart(1, { deletedAt: 'x' })]);
    click('Archived');
    await screen.findByText('Tops 1');
    await menuItem(0, 'Restore');
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore' }),
    );
    await waitFor(() => expect(restoreSizeChart).toHaveBeenCalledWith(id(1)));
  });

  it('never shows the rows of the tab before, and offers a retry on an error', async () => {
    renderAdmin(<SizeChartList />);
    await screen.findByText('Tops 1');
    vi.mocked(listSizeCharts).mockRejectedValueOnce(new AdminApiError('INTERNAL', 500));
    click('All');
    expect(screen.queryByText('Tops 1')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Tops 1')).toBeInTheDocument();
  });

  it('puts the row an audit link leads to on top', async () => {
    search = new URLSearchParams({ status: 'all', highlight: id(2) });
    vi.mocked(getSizeChart).mockResolvedValue(chart(2));
    renderAdmin(<SizeChartList />);
    await screen.findByText('Tops 1');
    await waitFor(() =>
      expect(screen.getAllByRole('row').map((r) => r.textContent ?? '')[1]).toContain('Tops 2'),
    );
    expect(screen.getAllByText('Tops 2')).toHaveLength(1);
  });
});
