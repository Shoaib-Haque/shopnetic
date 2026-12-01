import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderAdmin } from '@/test/render';
import { AdminApiError } from '@/features/admin-api/client';
import { adjustBuyerPoints, findPointsBuyer, getPointsLiability, listPointsEntries } from './api';
import { BuyerPointsView } from './buyer-points-view';

vi.mock('./api', () => ({
  findPointsBuyer: vi.fn(),
  listPointsEntries: vi.fn(),
  adjustBuyerPoints: vi.fn(),
  getPointsLiability: vi.fn(),
}));

const BUYER = {
  accountId: '01a22c12-0000-7000-8000-0000000000b1',
  email: 'buyer@shopnetic.test',
  balance: 1500,
};

describe('BuyerPointsView (C6a, plan/34 LP8)', () => {
  beforeEach(() => {
    vi.mocked(getPointsLiability).mockResolvedValue({ owedPoints: 1500, ledgerMinor: 1500 });
    vi.mocked(findPointsBuyer).mockResolvedValue(BUYER);
    vi.mocked(listPointsEntries).mockResolvedValue({ data: [], meta: { nextCursor: null } });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  async function find() {
    renderAdmin(<BuyerPointsView locale="en" />);
    fireEvent.change(screen.getByLabelText('Buyer email'), {
      target: { value: 'buyer@shopnetic.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Find buyer' }));
    await screen.findByTestId('buyer-points-balance');
  }

  it('finds a buyer and shows the balance and the total owed', async () => {
    await find();
    expect(screen.getByTestId('buyer-points-balance')).toHaveTextContent('1,500 points ($15.00)');
    expect(screen.getByTestId('points-owed')).toHaveTextContent('1,500');
    expect(screen.getByText('No points yet.')).toBeInTheDocument();
  });

  it('checks the form: needs a reason and never more than the balance; nothing is sent', async () => {
    await find();
    fireEvent.change(screen.getByLabelText('Points (+ or −)'), { target: { value: '-2000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('The buyer has only 1,500 points.')).toBeInTheDocument();
    expect(screen.getByText('Enter a reason (at least 3 characters).')).toBeInTheDocument();
    expect(adjustBuyerPoints).not.toHaveBeenCalled();
  });

  it('adds points and shows the new balance; a 403 shows the permission message', async () => {
    vi.mocked(adjustBuyerPoints).mockResolvedValueOnce({ ...BUYER, balance: 2000 });
    await find();
    fireEvent.change(screen.getByLabelText('Points (+ or −)'), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Late parcel' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(adjustBuyerPoints).toHaveBeenCalledWith(BUYER.accountId, {
        points: 500,
        reason: 'Late parcel',
      }),
    );
    expect(await screen.findByText('2,000 points ($20.00)')).toBeInTheDocument();

    vi.mocked(adjustBuyerPoints).mockRejectedValueOnce(new AdminApiError('FORBIDDEN', 403));
    fireEvent.change(screen.getByLabelText('Points (+ or −)'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Goodwill' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('You do not have permission to do this.')).toBeInTheDocument();
  });

  it('an unknown email says so', async () => {
    vi.mocked(findPointsBuyer).mockRejectedValueOnce(new AdminApiError('NOT_FOUND', 404));
    renderAdmin(<BuyerPointsView locale="en" />);
    fireEvent.change(screen.getByLabelText('Buyer email'), { target: { value: 'no@x.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find buyer' }));
    expect(await screen.findByText('No buyer with that email.')).toBeInTheDocument();
  });
});
