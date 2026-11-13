import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import type { Warehouse } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { WarehouseList } from './warehouse-list';

describe('WarehouseList', () => {
  const baseWarehouses: Warehouse[] = [
    {
      id: 'wh-1',
      sellerId: 'sel-1',
      name: 'Main Distribution Center',
      isDefault: true,
      address: {
        line1: '100 Industrial Pkwy',
        city: 'Seattle',
        state: 'WA',
        postalCode: '98101',
        country: 'US',
      },
      createdAt: '2026-10-01T10:00:00.000Z',
      updatedAt: '2026-10-01T10:00:00.000Z',
      deletedAt: null,
    },
    {
      id: 'wh-2',
      sellerId: 'sel-1',
      name: 'East Coast Hub',
      isDefault: false,
      address: {
        line1: '200 Logistics Blvd',
        city: 'Newark',
        state: 'NJ',
        postalCode: '07101',
        country: 'US',
      },
      createdAt: '2026-10-02T10:00:00.000Z',
      updatedAt: '2026-10-02T10:00:00.000Z',
      deletedAt: null,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('renders initial warehouses list with default badge', () => {
    renderSeller(<WarehouseList initialWarehouses={baseWarehouses} locale="en" />);

    expect(screen.getByText('Main Distribution Center')).toBeInTheDocument();
    expect(screen.getByText('East Coast Hub')).toBeInTheDocument();
    expect(screen.getByText('Default')).toBeInTheDocument();
    expect(screen.getByText('100 Industrial Pkwy')).toBeInTheDocument();
  });

  it('renders empty state when no warehouses exist', () => {
    renderSeller(<WarehouseList initialWarehouses={[]} locale="en" />);

    expect(screen.getByText('No warehouses yet')).toBeInTheDocument();
  });

  it('displays blocked delete modal when warehouse deletion is blocked due to stock (decision 4a)', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      status: 409,
      ok: false,
      json: async () => ({
        error: {
          code: 'WAREHOUSE_HAS_STOCK',
          detail: 'cannot delete warehouse while 2 stock record(s) have positive on-hand units',
        },
      }),
    });

    renderSeller(<WarehouseList initialWarehouses={baseWarehouses} locale="en" />);

    const deleteButtons = screen.getAllByRole('button', { name: /delete/i });
    fireEvent.click(deleteButtons[0]!);

    // Confirm dialog opens
    expect(screen.getByRole('heading', { name: 'Delete Warehouse' })).toBeInTheDocument();
    const confirmBtn = screen.getByRole('button', { name: 'Delete Warehouse' });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByText('Cannot Delete Warehouse')).toBeInTheDocument();
      expect(
        screen.getByText(
          /cannot delete warehouse while stock records have positive on-hand or reserved units/i,
        ),
      ).toBeInTheDocument();
    });
  });
});
