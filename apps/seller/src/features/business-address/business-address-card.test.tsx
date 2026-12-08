import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderSeller } from '@/test/render';
import { BusinessAddressCard } from './business-address-card';

const UPDATED = '2026-12-08T10:00:00.000Z';
const ADDR = {
  line1: '100 Main St',
  city: 'Austin',
  state: 'TX',
  postalCode: '78701',
  country: 'US',
};

const fetchMock = () => global.fetch as ReturnType<typeof vi.fn>;

describe('BusinessAddressCard (plan/46 INV-D11)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
  });

  it('shows the saved address and saves a change with the edit guard', async () => {
    fetchMock().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          updatedAt: '2026-12-08T11:00:00.000Z',
          businessAddress: { ...ADDR, line1: '200 Oak Ave' },
        },
      }),
    });
    renderSeller(<BusinessAddressCard seller={{ updatedAt: UPDATED, businessAddress: ADDR }} />);

    expect(screen.getByTestId('ba-line1')).toHaveValue('100 Main St');
    fireEvent.change(screen.getByTestId('ba-line1'), { target: { value: '200 Oak Ave' } });
    fireEvent.click(screen.getByTestId('btn-save-business-address'));

    await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock().mock.calls[0] ?? [];
    expect(url).toBe('/api/seller/me/business-address');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({
      businessAddress: { ...ADDR, line1: '200 Oak Ave' },
      expectedUpdatedAt: UPDATED,
    });
    await waitFor(() => expect(screen.getByTestId('btn-save-business-address')).not.toBeDisabled());
  });

  it('blocks saving an empty address with one message per field', () => {
    renderSeller(<BusinessAddressCard seller={{ updatedAt: UPDATED, businessAddress: null }} />);
    fireEvent.click(screen.getByTestId('btn-save-business-address'));

    expect(fetchMock()).not.toHaveBeenCalled();
    expect(screen.getByText('Select a country.')).toBeInTheDocument();
    expect(screen.getByText('Enter the street address.')).toBeInTheDocument();
    expect(screen.getByText('Enter the city.')).toBeInTheDocument();
    expect(screen.getByText('Enter the postal code.')).toBeInTheDocument();

    // Editing a field clears its message only.
    fireEvent.change(screen.getByTestId('ba-city'), { target: { value: 'Austin' } });
    expect(screen.queryByText('Enter the city.')).not.toBeInTheDocument();
    expect(screen.getByText('Enter the street address.')).toBeInTheDocument();
  });

  it('checks the postal code against the country', () => {
    renderSeller(<BusinessAddressCard seller={{ updatedAt: UPDATED, businessAddress: ADDR }} />);
    fireEvent.change(screen.getByTestId('ba-postalCode'), { target: { value: 'ABC' } });
    fireEvent.click(screen.getByTestId('btn-save-business-address'));
    expect(fetchMock()).not.toHaveBeenCalled();
    expect(
      screen.getByText("This postal code does not match the country's format."),
    ).toBeInTheDocument();
  });

  it('shows the conflict banner on 409 and reloads the fresh address', async () => {
    fetchMock()
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({}) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            updatedAt: '2026-12-08T12:00:00.000Z',
            businessAddress: { ...ADDR, city: 'Dallas', postalCode: '75201' },
          },
        }),
      });
    renderSeller(<BusinessAddressCard seller={{ updatedAt: UPDATED, businessAddress: ADDR }} />);
    fireEvent.click(screen.getByTestId('btn-save-business-address'));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('changed elsewhere'));
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.getByTestId('ba-city')).toHaveValue('Dallas'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
