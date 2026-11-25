import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ShippingPriceView } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { AdminApiError } from '@/features/admin-api/client';
import { getShippingPrice, updateShippingPrice } from './api';
import { ShippingPriceForm } from './shipping-price-form';

vi.mock('./api', () => ({
  getShippingPrice: vi.fn(),
  updateShippingPrice: vi.fn(),
}));

const mockedGetShippingPrice = vi.mocked(getShippingPrice);
const mockedUpdateShippingPrice = vi.mocked(updateShippingPrice);

const MOCK_VIEW: ShippingPriceView = {
  flatRateMinor: 499,
  freeOverMinor: 5000,
  currency: 'USD',
  updatedBy: {
    id: '01a00000-0000-0000-0000-000000000001',
    email: 'admin@shopnetic.com',
  },
  updatedAt: '2026-11-24T18:00:00.000Z',
};

describe('ShippingPriceForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders initial loaded values, attribution and pricing preview', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(<ShippingPriceForm locale="en" />);

    expect(await screen.findByDisplayValue('4.99')).toBeInTheDocument();
    expect(screen.getByDisplayValue('50.00')).toBeInTheDocument();

    // Check pricing preview
    expect(screen.getByText('Items $49.99 → shipping $4.99; $50.00 → free')).toBeInTheDocument();

    // Check last changed attribution
    expect(screen.getByText(/by admin@shopnetic\.com/)).toBeInTheDocument();

    // Save button disabled initially (form is clean)
    const saveButton = screen.getByRole('button', { name: /save changes/i });
    expect(saveButton).toBeDisabled();
  });

  it('enables save when flat rate changes, updates preview, and saves successfully', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);
    mockedUpdateShippingPrice.mockResolvedValueOnce({
      ...MOCK_VIEW,
      flatRateMinor: 650,
      updatedAt: '2026-11-24T19:00:00.000Z',
    });

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '6.50' } });

    // Preview updates dynamically
    expect(screen.getByText('Items $49.99 → shipping $6.50; $50.00 → free')).toBeInTheDocument();

    const saveButton = screen.getByRole('button', { name: /save changes/i });
    expect(saveButton).toBeEnabled();

    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(mockedUpdateShippingPrice).toHaveBeenCalledWith({
        flatRateMinor: 650,
        freeOverMinor: 5000,
        expectedUpdatedAt: '2026-11-24T18:00:00.000Z',
      });
    });

    // Form returns to clean state
    await waitFor(() => {
      expect(saveButton).toBeDisabled();
    });
  });

  it('validates flat rate input bounds and disables save on invalid input', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '1500.00' } });
    fireEvent.blur(flatInput);

    expect(
      await screen.findByText(
        'Flat rate must be between $0.00 and $1,000.00 with up to 2 decimal places.',
      ),
    ).toBeInTheDocument();

    const saveButton = screen.getByRole('button', { name: /save changes/i });
    expect(saveButton).toBeDisabled();
  });

  it('toggles free-over switch off and on, preserving typed amount (round-trip)', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(<ShippingPriceForm locale="en" />);

    const freeInput = await screen.findByDisplayValue('50.00');
    // Type a custom amount
    fireEvent.change(freeInput, { target: { value: '75.50' } });
    expect(screen.getByDisplayValue('75.50')).toBeInTheDocument();

    // Toggle switch off
    const toggle = screen.getByRole('switch');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-checked', 'false');
    // Amount input is hidden when switch is off
    expect(screen.queryByDisplayValue('75.50')).not.toBeInTheDocument();

    // Preview shows free shipping disabled
    expect(
      screen.getByText('Items $50.00 → shipping $4.99 (free shipping disabled)'),
    ).toBeInTheDocument();

    // Toggle switch back on
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');

    // Amount input is restored with previously typed 75.50
    expect(screen.getByDisplayValue('75.50')).toBeInTheDocument();
  });

  it('handles 409 conflict by notifying and reloading fresh values', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);
    mockedUpdateShippingPrice.mockRejectedValueOnce(
      new AdminApiError('CONFLICT', 409, { detail: 'shipping price changed since it was loaded' }),
    );

    const freshView: ShippingPriceView = {
      ...MOCK_VIEW,
      flatRateMinor: 799,
      freeOverMinor: 6000,
      updatedAt: '2026-11-24T20:00:00.000Z',
    };
    mockedGetShippingPrice.mockResolvedValueOnce(freshView);

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '5.99' } });

    const saveButton = screen.getByRole('button', { name: /save changes/i });
    fireEvent.click(saveButton);

    // Conflict toast appears
    expect(
      await screen.findByText(
        'Shipping price was changed by someone else. Fresh values have been loaded.',
      ),
    ).toBeInTheDocument();

    // Fresh values reloaded into form
    await waitFor(() => {
      expect(screen.getByDisplayValue('7.99')).toBeInTheDocument();
      expect(screen.getByDisplayValue('60.00')).toBeInTheDocument();
    });
  });

  it('renders error state on initial load failure with retry button', async () => {
    mockedGetShippingPrice.mockRejectedValueOnce(new Error('Network error'));

    renderAdmin(<ShippingPriceForm locale="en" />);

    expect(await screen.findByText('Failed to load shipping price.')).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: /try again/i });

    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);
    fireEvent.click(retryBtn);

    expect(await screen.findByDisplayValue('4.99')).toBeInTheDocument();
  });

  it('registers beforeunload handler when dirty and removes it when clean', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);
    const addEventListenerSpy = vi.spyOn(window, 'addEventListener');
    const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener');

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '5.99' } });

    expect(addEventListenerSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));

    // Reset back to original value
    fireEvent.change(flatInput, { target: { value: '4.99' } });
    expect(removeEventListenerSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));
  });
});
