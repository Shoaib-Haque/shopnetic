import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderAdmin } from '@/test/render';
import { AdminApiError } from '@/features/admin-api/client';
import { listTaxCodes } from './api';
import { TaxCodePicker } from './tax-code-picker';

vi.mock('./api', () => ({ listTaxCodes: vi.fn() }));
const mockedList = vi.mocked(listTaxCodes);

const CODES = [
  { id: 'txcd_30011000', name: 'Clothing & Footwear', description: 'Everyday wear' },
  { id: 'txcd_99999999', name: 'General - Tangible Goods', description: 'Physical goods' },
];

afterEach(() => {
  cleanup();
  mockedList.mockReset();
});

function renderPicker(onChange = vi.fn()) {
  renderAdmin(
    <TaxCodePicker
      id="tc"
      value={null}
      onChange={onChange}
      inherited={{ code: 'txcd_99999999', source: 'default', categoryName: null }}
    />,
  );
  return onChange;
}

describe('TaxCodePicker (plan/33 TX-T4)', () => {
  it('searches by name, code or description and returns the picked code', async () => {
    mockedList.mockResolvedValue(CODES);
    const onChange = renderPicker();
    const picker = await screen.findByRole('combobox');
    await waitFor(() => expect(picker).toHaveTextContent('Default: General - Tangible Goods'));
    fireEvent.click(picker);
    fireEvent.change(screen.getByPlaceholderText('Search tax codes…'), {
      target: { value: 'everyday' },
    });
    expect(screen.queryByRole('option', { name: /^General - Tangible Goods\s*txcd/ })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /Clothing & Footwear/ }));
    expect(onChange).toHaveBeenCalledWith('txcd_30011000');

    fireEvent.click(picker);
    fireEvent.change(screen.getByPlaceholderText('Search tax codes…'), {
      target: { value: 'zzz' },
    });
    expect(screen.getByText('No tax codes match.')).toBeInTheDocument();
  });

  it('a failed load says so and can try again; offline gets its own message', async () => {
    mockedList.mockRejectedValueOnce(new AdminApiError('TAX_CODES_UNAVAILABLE', 503));
    renderPicker();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the tax codes.');
    expect(screen.getByRole('combobox')).toBeDisabled();

    mockedList.mockResolvedValueOnce(CODES);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('combobox')).not.toBeDisabled());
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();

    mockedList.mockRejectedValueOnce(new AdminApiError('OFFLINE', 0));
    renderPicker();
    expect(await screen.findByRole('alert')).toHaveTextContent("You're offline.");
  });
});
