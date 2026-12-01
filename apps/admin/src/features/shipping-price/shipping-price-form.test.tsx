import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ShippingPriceView } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { AdminApiError } from '@/features/admin-api/client';
import { getShippingPrice, updateShippingPrice } from './api';
import { ShippingPriceForm } from './shipping-price-form';

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}));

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

  it('refuses flat rate exceeding $1,000.00, empty, or nan', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');

    // Too high
    fireEvent.change(flatInput, { target: { value: '1000.01' } });
    fireEvent.blur(flatInput);
    expect(await screen.findByText('Flat rate cannot exceed $1,000.00.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();

    // Empty / required
    fireEvent.change(flatInput, { target: { value: '' } });
    fireEvent.blur(flatInput);
    expect(await screen.findByText('Flat rate is required.')).toBeInTheDocument();

    // NaN
    fireEvent.change(flatInput, { target: { value: 'abc' } });
    fireEvent.blur(flatInput);
    expect(await screen.findByText('Flat rate must be a valid number.')).toBeInTheDocument();
  });

  it('refuses free-over 1000000.01 and 0, and nan or empty', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(<ShippingPriceForm locale="en" />);

    const freeInput = await screen.findByDisplayValue('50.00');

    // 1000000.01 refused
    fireEvent.change(freeInput, { target: { value: '1000000.01' } });
    fireEvent.blur(freeInput);
    expect(
      await screen.findByText('Free shipping threshold cannot exceed $1,000,000.00.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();

    // 0 refused
    fireEvent.change(freeInput, { target: { value: '0' } });
    fireEvent.blur(freeInput);
    expect(
      await screen.findByText('Free shipping threshold must be at least $0.01.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();

    // Empty refused
    fireEvent.change(freeInput, { target: { value: '' } });
    fireEvent.blur(freeInput);
    expect(
      await screen.findByText('Free shipping threshold is required when enabled.'),
    ).toBeInTheDocument();

    // NaN refused
    fireEvent.change(freeInput, { target: { value: 'abc' } });
    fireEvent.blur(freeInput);
    expect(
      await screen.findByText('Free shipping threshold must be a valid number.'),
    ).toBeInTheDocument();
  });

  it('refuses 3 decimal places on both fields', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '4.999' } });
    fireEvent.blur(flatInput);
    expect(
      await screen.findByText('Flat rate cannot have more than 2 decimal places.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();

    const freeInput = screen.getByDisplayValue('50.00');
    fireEvent.change(freeInput, { target: { value: '50.001' } });
    fireEvent.blur(freeInput);
    expect(
      await screen.findByText('Free shipping threshold cannot have more than 2 decimal places.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();
  });

  it('parses text without float rounding: 0.29, 4.35 and 1.15 send 29, 435, 115', async () => {
    mockedGetShippingPrice.mockResolvedValue(MOCK_VIEW);
    mockedUpdateShippingPrice.mockImplementation(async (payload) => ({
      ...MOCK_VIEW,
      flatRateMinor: payload.flatRateMinor,
      freeOverMinor: payload.freeOverMinor,
      updatedAt: '2026-11-24T19:00:00.000Z',
    }));

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    const freeInput = screen.getByDisplayValue('50.00');
    const saveButton = screen.getByRole('button', { name: /save changes/i });

    // 0.29 -> 29 minor
    fireEvent.change(flatInput, { target: { value: '0.29' } });
    // 4.35 -> 435 minor
    fireEvent.change(freeInput, { target: { value: '4.35' } });

    fireEvent.click(saveButton);
    await waitFor(() => {
      expect(mockedUpdateShippingPrice).toHaveBeenCalledWith({
        flatRateMinor: 29,
        freeOverMinor: 435,
        expectedUpdatedAt: '2026-11-24T18:00:00.000Z',
      });
    });

    // 1.15 -> 115 minor
    fireEvent.change(flatInput, { target: { value: '1.15' } });
    fireEvent.click(saveButton);
    await waitFor(() => {
      expect(mockedUpdateShippingPrice).toHaveBeenCalledWith({
        flatRateMinor: 115,
        freeOverMinor: 435,
        expectedUpdatedAt: '2026-11-24T19:00:00.000Z',
      });
    });
  });

  it('toggles free-over switch off and sends null', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);
    mockedUpdateShippingPrice.mockResolvedValueOnce({
      ...MOCK_VIEW,
      freeOverMinor: null,
      updatedAt: '2026-11-24T19:00:00.000Z',
    });

    renderAdmin(<ShippingPriceForm locale="en" />);

    const freeInput = await screen.findByDisplayValue('50.00');
    fireEvent.change(freeInput, { target: { value: '75.50' } });

    // Toggle switch off
    const toggle = screen.getByRole('switch');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    const saveButton = screen.getByRole('button', { name: /save changes/i });
    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(mockedUpdateShippingPrice).toHaveBeenCalledWith({
        flatRateMinor: 499,
        freeOverMinor: null,
        expectedUpdatedAt: '2026-11-24T18:00:00.000Z',
      });
    });
  });

  it('submitting twice rapidly sends only one PUT request (submittingRef guard)', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);
    let resolveUpdate: (val: ShippingPriceView) => void = () => {};
    mockedUpdateShippingPrice.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUpdate = resolve;
        }),
    );

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '6.50' } });

    const saveButton = screen.getByRole('button', { name: /save changes/i });
    const form = saveButton.closest('form')!;
    // Dispatch two submit events in the same synchronous turn before React re-renders
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    expect(mockedUpdateShippingPrice).toHaveBeenCalledTimes(1);

    resolveUpdate({ ...MOCK_VIEW, flatRateMinor: 650 });
  });

  it('shows success toast on save and save-error toast on 500 failure', async () => {
    mockedGetShippingPrice.mockResolvedValue(MOCK_VIEW);
    mockedUpdateShippingPrice.mockResolvedValueOnce({
      ...MOCK_VIEW,
      flatRateMinor: 650,
      updatedAt: '2026-11-24T19:00:00.000Z',
    });

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '6.50' } });

    const saveButton = screen.getByRole('button', { name: /save changes/i });
    fireEvent.click(saveButton);

    // Success toast appears
    expect(await screen.findByText('Shipping price updated.')).toBeInTheDocument();

    // Now test save-error on 500 failure
    fireEvent.change(flatInput, { target: { value: '7.50' } });
    mockedUpdateShippingPrice.mockRejectedValueOnce(
      new AdminApiError('INTERNAL_ERROR', 500, { detail: 'Database error' }),
    );
    fireEvent.click(saveButton);

    expect(await screen.findByText('Failed to save shipping price.')).toBeInTheDocument();
  });

  it('renders OFFLINE, FORBIDDEN, RATE_LIMITED, and 500 texts for load', async () => {
    // 1. OFFLINE
    mockedGetShippingPrice.mockRejectedValueOnce(new AdminApiError('OFFLINE', 0));
    const { unmount: unmount1 } = renderAdmin(<ShippingPriceForm locale="en" />);
    expect(
      await screen.findByText('You appear to be offline. Check your connection and try again.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    unmount1();

    // 2. FORBIDDEN (shows no access text, and NO Try again button)
    mockedGetShippingPrice.mockRejectedValueOnce(new AdminApiError('FORBIDDEN', 403));
    const { unmount: unmount2 } = renderAdmin(<ShippingPriceForm locale="en" />);
    expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
    unmount2();

    // 3. RATE_LIMITED
    mockedGetShippingPrice.mockRejectedValueOnce(new AdminApiError('RATE_LIMITED', 429));
    const { unmount: unmount3 } = renderAdmin(<ShippingPriceForm locale="en" />);
    expect(
      await screen.findByText('Too many attempts. Please wait a bit and try again.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    unmount3();

    // 4. 500
    mockedGetShippingPrice.mockRejectedValueOnce(new AdminApiError('INTERNAL_ERROR', 500));
    renderAdmin(<ShippingPriceForm locale="en" />);
    expect(await screen.findByText('Failed to load shipping price.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('shows OFFLINE, FORBIDDEN, RATE_LIMITED, and VALIDATION_ERROR toasts on save', async () => {
    mockedGetShippingPrice.mockResolvedValue(MOCK_VIEW);
    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    const saveButton = screen.getByRole('button', { name: /save changes/i });

    // OFFLINE
    fireEvent.change(flatInput, { target: { value: '5.10' } });
    mockedUpdateShippingPrice.mockRejectedValueOnce(new AdminApiError('OFFLINE', 0));
    fireEvent.click(saveButton);
    expect(
      await screen.findByText('You appear to be offline. Check your connection and try again.'),
    ).toBeInTheDocument();

    // FORBIDDEN
    fireEvent.change(flatInput, { target: { value: '5.20' } });
    mockedUpdateShippingPrice.mockRejectedValueOnce(new AdminApiError('FORBIDDEN', 403));
    fireEvent.click(saveButton);
    expect(await screen.findByText('You do not have permission to do that.')).toBeInTheDocument();

    // RATE_LIMITED
    fireEvent.change(flatInput, { target: { value: '5.30' } });
    mockedUpdateShippingPrice.mockRejectedValueOnce(new AdminApiError('RATE_LIMITED', 429));
    fireEvent.click(saveButton);
    expect(
      await screen.findByText('Too many attempts. Please wait a bit and try again.'),
    ).toBeInTheDocument();

    // VALIDATION_ERROR
    fireEvent.change(flatInput, { target: { value: '5.40' } });
    mockedUpdateShippingPrice.mockRejectedValueOnce(new AdminApiError('VALIDATION_ERROR', 400));
    fireEvent.click(saveButton);
    expect(await screen.findByText('Please check the amounts.')).toBeInTheDocument();
  });

  it('prevents beforeunload event when form is dirty', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '5.99' } });

    const beforeUnloadEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(beforeUnloadEvent);

    expect(beforeUnloadEvent.defaultPrevented).toBe(true);
  });

  it('disables inputs and switch while saving', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);
    let resolveUpdate: (val: ShippingPriceView) => void = () => {};
    mockedUpdateShippingPrice.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUpdate = resolve;
        }),
    );

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    const freeInput = screen.getByDisplayValue('50.00');
    const switchToggle = screen.getByRole('switch');
    const saveButton = screen.getByRole('button', { name: /save changes/i });

    fireEvent.change(flatInput, { target: { value: '6.50' } });
    fireEvent.click(saveButton);

    // While saving is true
    expect(flatInput).toBeDisabled();
    expect(freeInput).toBeDisabled();
    expect(switchToggle).toBeDisabled();

    // Finish save
    resolveUpdate({ ...MOCK_VIEW, flatRateMinor: 650 });
    await waitFor(() => {
      expect(flatInput).not.toBeDisabled();
      expect(freeInput).not.toBeDisabled();
      expect(switchToggle).not.toBeDisabled();
    });
  });

  it('prompts with ConfirmDialog on in-app link click when dirty and navigates on discard', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(
      <div>
        <ShippingPriceForm locale="en" />
        <a href="/en/x7f2k9t3m1qp/staff" id="test-nav-link">
          Staff
        </a>
      </div>,
    );

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '5.99' } });

    const testLink = screen.getByText('Staff');
    fireEvent.click(testLink);

    // Discard modal appears
    expect(await screen.findByText('Discard changes?')).toBeInTheDocument();
    expect(
      screen.getByText('You have unsaved changes. If you close now, they will be lost.'),
    ).toBeInTheDocument();

    const discardBtn = screen.getByRole('button', { name: 'Discard' });
    fireEvent.click(discardBtn);

    expect(mockPush).toHaveBeenCalledWith('/en/x7f2k9t3m1qp/staff');
  });

  it('handles 409 conflict: reloads fresh values and displays conflict toast', async () => {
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

    // Fresh values reloaded and conflict toast appears
    expect(
      await screen.findByText(
        'Shipping price was changed by someone else. Fresh values have been loaded.',
      ),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByDisplayValue('7.99')).toBeInTheDocument();
      expect(screen.getByDisplayValue('60.00')).toBeInTheDocument();
    });
  });

  it('handles 409 conflict with failing reload: preserves error code, disables guards, and clean on retry', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);
    mockedUpdateShippingPrice.mockRejectedValueOnce(
      new AdminApiError('CONFLICT', 409, { detail: 'shipping price changed' }),
    );
    // Refetch fails with OFFLINE
    mockedGetShippingPrice.mockRejectedValueOnce(new AdminApiError('OFFLINE', 0));

    renderAdmin(
      <div>
        <ShippingPriceForm locale="en" />
        <a href="/en/x7f2k9t3m1qp/audit-log" id="test-audit-link">
          Audit log
        </a>
      </div>,
    );

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '5.99' } });

    const saveButton = screen.getByRole('button', { name: /save changes/i });
    fireEvent.click(saveButton);

    // Shows OFFLINE load error text (verifying F3)
    expect(
      await screen.findByText('You appear to be offline. Check your connection and try again.'),
    ).toBeInTheDocument();

    // Clicking link while in error view does NOT prevent default and does NOT open discard dialog (verifying F1)
    const auditLink = screen.getByText('Audit log');
    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    auditLink.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(false);
    expect(screen.queryByText('Discard changes?')).not.toBeInTheDocument();

    // beforeunload is also not prevented while in error view
    const beforeUnloadEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(beforeUnloadEvent);
    expect(beforeUnloadEvent.defaultPrevented).toBe(false);

    // Now retry succeeds
    const freshView: ShippingPriceView = {
      ...MOCK_VIEW,
      flatRateMinor: 525,
      freeOverMinor: 6000,
      updatedAt: '2026-11-24T21:00:00.000Z',
    };
    mockedGetShippingPrice.mockResolvedValueOnce(freshView);

    const retryButton = screen.getByRole('button', { name: /try again/i });
    fireEvent.click(retryButton);

    // Successfully loaded fresh values
    expect(await screen.findByDisplayValue('5.25')).toBeInTheDocument();
    expect(screen.getByDisplayValue('60.00')).toBeInTheDocument();

    // No discard dialog shown after successful retry
    expect(screen.queryByText('Discard changes?')).not.toBeInTheDocument();
  });

  it('restores remembered free-over amount when toggled off and back on', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(<ShippingPriceForm locale="en" />);

    const freeInput = await screen.findByDisplayValue('50.00');
    fireEvent.change(freeInput, { target: { value: '75.50' } });

    const toggle = screen.getByRole('switch');
    // Toggle switch off
    fireEvent.click(toggle);
    expect(screen.queryByDisplayValue('75.50')).not.toBeInTheDocument();

    // Toggle switch back on
    fireEvent.click(toggle);
    expect(screen.getByDisplayValue('75.50')).toBeInTheDocument();
  });

  it('pads single decimal place: "6.5" sends 650 minor', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);
    mockedUpdateShippingPrice.mockResolvedValueOnce({
      ...MOCK_VIEW,
      flatRateMinor: 650,
      updatedAt: '2026-11-24T19:00:00.000Z',
    });

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '6.5' } });

    const saveButton = screen.getByRole('button', { name: /save changes/i });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(mockedUpdateShippingPrice).toHaveBeenCalledWith({
        flatRateMinor: 650,
        freeOverMinor: 5000,
        expectedUpdatedAt: '2026-11-24T18:00:00.000Z',
      });
    });
  });

  it('does not block link clicks or open dialog when form is clean', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(
      <div>
        <ShippingPriceForm locale="en" />
        <a href="/en/x7f2k9t3m1qp/staff" id="test-nav-link">
          Staff
        </a>
      </div>,
    );

    await screen.findByDisplayValue('4.99');

    const testLink = screen.getByText('Staff');
    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    testLink.dispatchEvent(clickEvent);

    expect(clickEvent.defaultPrevented).toBe(false);
    expect(screen.queryByText('Discard changes?')).not.toBeInTheDocument();
  });

  it('does not block ctrl+click or meta+click even when dirty', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(
      <div>
        <ShippingPriceForm locale="en" />
        <a href="/en/x7f2k9t3m1qp/staff" id="test-nav-link">
          Staff
        </a>
      </div>,
    );

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '5.99' } });

    const testLink = screen.getByText('Staff');
    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    testLink.dispatchEvent(clickEvent);

    expect(clickEvent.defaultPrevented).toBe(false);
    expect(screen.queryByText('Discard changes?')).not.toBeInTheDocument();
  });

  it('takes exactly the max on both fields, written with commas ("1,000" and "1,000,000")', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);
    mockedUpdateShippingPrice.mockResolvedValueOnce({
      ...MOCK_VIEW,
      flatRateMinor: 100_000,
      freeOverMinor: 100_000_000,
    });

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    const freeInput = screen.getByDisplayValue('50.00');
    fireEvent.change(flatInput, { target: { value: '1,000' } });
    fireEvent.blur(flatInput);
    fireEvent.change(freeInput, { target: { value: '1,000,000.00' } });
    fireEvent.blur(freeInput);

    expect(screen.queryByText('Flat rate cannot exceed $1,000.00.')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Free shipping threshold cannot exceed $1,000,000.00.'),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => {
      expect(mockedUpdateShippingPrice).toHaveBeenCalledWith({
        flatRateMinor: 100_000,
        freeOverMinor: 100_000_000,
        expectedUpdatedAt: '2026-11-24T18:00:00.000Z',
      });
    });
  });

  it('reads ".5" as $0.50 and shows a $0 flat rate as "free" in the preview', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    fireEvent.change(flatInput, { target: { value: '.5' } });
    expect(screen.getByText('Items $49.99 → shipping $0.50; $50.00 → free')).toBeInTheDocument();

    fireEvent.change(flatInput, { target: { value: '0' } });
    expect(screen.getByText('Items $49.99 → shipping free; $50.00 → free')).toBeInTheDocument();
  });

  it('shows no field error until the field is left (blur)', async () => {
    mockedGetShippingPrice.mockResolvedValueOnce(MOCK_VIEW);

    renderAdmin(<ShippingPriceForm locale="en" />);

    const flatInput = await screen.findByDisplayValue('4.99');
    const freeInput = screen.getByDisplayValue('50.00');
    fireEvent.change(flatInput, { target: { value: 'abc' } });
    fireEvent.change(freeInput, { target: { value: 'abc' } });

    expect(screen.queryByText('Flat rate must be a valid number.')).not.toBeInTheDocument();
    expect(screen.queryByText(/threshold must be a valid number/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();

    fireEvent.blur(flatInput);
    fireEvent.blur(freeInput);
    expect(await screen.findByText('Flat rate must be a valid number.')).toBeInTheDocument();
    expect(screen.getByText(/threshold must be a valid number/i)).toBeInTheDocument();
  });
});
